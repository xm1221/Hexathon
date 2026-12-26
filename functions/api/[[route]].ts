import { Hono } from 'hono';
import { handle } from 'hono/cloudflare-pages';
import { z } from 'zod';
import {
  CONTEST_PHASES,
  ContestRulesSchema,
  EnvManifestSchema,
  type ContestConfigResponse,
  type PublicEntryDetail,
  type PublicEntrySummary,
  type PublicScoreItem,
  type ReviewStatus,
  type UserRole,
  type VerifyResponse,
} from '../../src/shared/types';
import {
  deriveCredentials,
  hashOpenId,
  parsePatternSecretInput,
} from '../../src/shared/patternAuth';
import { computeAllEntryScores, type RawScoreRow } from '../../src/shared/scoring';
import { VOCAB_VERSION } from '../../src/shared/vocab';
import {
  getContestSalt,
  parseCsvSet,
  timingSafeEqualStr,
  type Env,
} from '../_lib/env';
import {
  authenticateSecret,
  createBindPollToken,
  createSessionToken,
  generateBindCode,
  getContestState,
  safeParseEnvManifest,
  slugifyEntry,
  toPublicIdentity,
  tryResolveIdentityFromHeaders,
  verifyBindPollToken,
  verifySessionToken,
  verifyTurnstile,
  type EntryJoinRow,
  type IdentityRow,
} from '../_lib/helpers';

export const app = new Hono<{ Bindings: Env }>().basePath('/api');

app.onError((err, c) => {
  console.error('[Hexathon API Error]', err);
  return c.json({ error: '服务器内部错误，请稍后再试' }, 500);
});

// ============================================================================
// 公共配置与阶段
// ============================================================================

app.get('/config', async (c) => {
  const db = c.env.DB;
  const { phase, rules } = await getContestState(db);
  const [idCnt, entryCnt, approvedCnt, scoreCnt] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS cnt FROM identities').first<{ cnt: number }>(),
    db.prepare('SELECT COUNT(*) AS cnt FROM entries').first<{ cnt: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM entries WHERE review_status = 'approved'`)
      .first<{ cnt: number }>(),
    db.prepare('SELECT COUNT(*) AS cnt FROM scores').first<{ cnt: number }>(),
  ]);

  const resp: ContestConfigResponse = {
    phase,
    rules,
    turnstile_site_key: (c.env.VITE_TURNSTILE_SITE_KEY || '').trim(),
    vocab_version: VOCAB_VERSION,
    stats: {
      identities: idCnt?.cnt ?? 0,
      entries: entryCnt?.cnt ?? 0,
      approved_entries: approvedCnt?.cnt ?? 0,
      scores: scoreCnt?.cnt ?? 0,
    },
  };
  return c.json(resp);
});

// ============================================================================
// 身份绑定（短码申请 / 轮询 / 私钥解锁）
// ============================================================================

const BindCodeReqSchema = z.object({
  secret: z.string().min(1),
  turnstile_token: z.string().optional(),
});

app.post('/auth/bind-code', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsedReq = BindCodeReqSchema.safeParse(body);
  if (!parsedReq.success) {
    return c.json({ error: '请提供合法的图案私钥序列' }, 400);
  }

  const ts = await verifyTurnstile(
    c.env,
    parsedReq.data.turnstile_token,
    c.req.header('CF-Connecting-IP') || null,
  );
  if (!ts.ok) return c.json({ error: ts.error }, 403);

  const parsedSecret = parsePatternSecretInput(parsedReq.data.secret);
  if (!parsedSecret.ok) {
    return c.json({ error: parsedSecret.error }, 400);
  }

  const { phase, rules } = await getContestState(c.env.DB);
  const derived = await deriveCredentials(parsedSecret.canonical, getContestSalt(c.env));

  // 如果该 auth_hash 已绑定 QQ 群身份，直接返回已绑定状态
  const existing = await c.env.DB.prepare(
    'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE auth_hash = ?',
  )
    .bind(derived.authHash)
    .first<IdentityRow>();

  if (existing && existing.openid_hash) {
    const [myEntryRow, reviewCnt, sessionToken] = await Promise.all([
      c.env.DB.prepare(
        `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32
         FROM entries e JOIN identities i ON i.id = e.identity_id
         WHERE e.identity_id = ?`,
      )
        .bind(existing.id)
        .first<EntryJoinRow>(),
      c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM scores WHERE identity_id = ?')
        .bind(existing.id)
        .first<{ cnt: number }>(),
      createSessionToken(c.env, existing.id, existing.auth_hash),
    ]);
    return c.json({
      already_bound: true,
      identity: toPublicIdentity(existing),
      public_sigil_32: existing.public_sigil_32,
      session_token: sessionToken,
      reviews_given: reviewCnt?.cnt ?? 0,
      entry: myEntryRow
        ? {
            id: myEntryRow.id,
            title: myEntryRow.title,
            summary: myEntryRow.summary,
            doc_markdown: myEntryRow.doc_markdown,
            spell_code: myEntryRow.spell_code || '',
            spell_filename: myEntryRow.spell_filename || '',
            env_manifest: safeParseEnvManifest(myEntryRow.env_manifest),
            review_status: myEntryRow.review_status,
            review_note: myEntryRow.review_note,
            created_at: myEntryRow.created_at,
            updated_at: myEntryRow.updated_at,
          }
        : null,
    });
  }

  if (phase === 'ARCHIVED') {
    return c.json({ error: '赛事已进入归档期，暂停新凭证绑定' }, 403);
  }

  // 顺手清理过期未使用的短码
  const nowIso = new Date().toISOString();
  await c.env.DB.prepare(
    `DELETE FROM bind_codes WHERE status = 'pending' AND expires_at < ?`,
  )
    .bind(nowIso)
    .run();

  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  let code = '';
  for (let i = 0; i < 6; i++) {
    const candidate = generateBindCode(6);
    try {
      await c.env.DB.prepare(
        `INSERT INTO bind_codes (code, auth_hash, public_sigil_32, expires_at, status) VALUES (?, ?, ?, ?, 'pending')`,
      )
        .bind(candidate, derived.authHash, derived.publicSigil32, expiresAt)
        .run();
      code = candidate;
      break;
    } catch {
      // 主键冲突极低概率重试
    }
  }

  if (!code) {
    return c.json({ error: '短码生成繁忙，请重试' }, 503);
  }

  const pollToken = await createBindPollToken(c.env, code, derived.authHash);

  return c.json({
    already_bound: false,
    code,
    poll_token: pollToken,
    expires_at: expiresAt,
    public_sigil_32: derived.publicSigil32,
    bind_command: `${rules.bot_mention_hint} ${code}`,
  });
});

app.get('/auth/bind-status', async (c) => {
  const code = (c.req.query('code') || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return c.json({ error: '无效的 6 位绑定短码' }, 400);
  }

  const row = await c.env.DB.prepare(
    'SELECT code, auth_hash, public_sigil_32, expires_at, status FROM bind_codes WHERE code = ?',
  )
    .bind(code)
    .first<{
      code: string;
      auth_hash: string;
      public_sigil_32: string;
      expires_at: string;
      status: 'pending' | 'completed';
    }>();

  if (!row) {
    return c.json({ status: 'expired' });
  }

  if (row.status === 'completed') {
    const identity = await c.env.DB.prepare(
      'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE auth_hash = ?',
    )
      .bind(row.auth_hash)
      .first<IdentityRow>();

    // 仅当轮询方持有 /auth/bind-code 颁发的 poll_token 时才签发 session_token，防止群聊围观者凭公开短码窃取会话
    const canMintSession =
      identity !== null &&
      (await verifyBindPollToken(
        c.env,
        c.req.header('X-Hex-Bind-Poll'),
        row.code,
        row.auth_hash,
      ));

    if (identity && canMintSession) {
      const [myEntryRow, reviewCnt, sessionToken] = await Promise.all([
        c.env.DB.prepare(
          `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32
           FROM entries e JOIN identities i ON i.id = e.identity_id
           WHERE e.identity_id = ?`,
        )
          .bind(identity.id)
          .first<EntryJoinRow>(),
        c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM scores WHERE identity_id = ?')
          .bind(identity.id)
          .first<{ cnt: number }>(),
        createSessionToken(c.env, identity.id, identity.auth_hash),
      ]);

      return c.json({
        status: 'completed',
        identity: toPublicIdentity(identity),
        session_token: sessionToken,
        reviews_given: reviewCnt?.cnt ?? 0,
        entry: myEntryRow
          ? {
              id: myEntryRow.id,
              title: myEntryRow.title,
              summary: myEntryRow.summary,
              doc_markdown: myEntryRow.doc_markdown,
              spell_code: myEntryRow.spell_code || '',
              spell_filename: myEntryRow.spell_filename || '',
              env_manifest: safeParseEnvManifest(myEntryRow.env_manifest),
              review_status: myEntryRow.review_status,
              review_note: myEntryRow.review_note,
              created_at: myEntryRow.created_at,
              updated_at: myEntryRow.updated_at,
            }
          : null,
      });
    }

    return c.json({
      status: 'completed',
      identity: identity ? toPublicIdentity(identity) : null,
    });
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    return c.json({ status: 'expired' });
  }

  return c.json({
    status: 'pending',
    expires_at: row.expires_at,
    public_sigil_32: row.public_sigil_32,
  });
});

app.get('/auth/session', async (c) => {
  const row = await verifySessionToken(c.env, c.req.header('X-Hex-Session'));
  if (!row) {
    return c.json({ error: '会话已过期或无效，请重新验证' }, 401);
  }
  const [myEntryRow, reviewCnt] = await Promise.all([
    c.env.DB.prepare(
      `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32
       FROM entries e JOIN identities i ON i.id = e.identity_id
       WHERE e.identity_id = ?`,
    )
      .bind(row.id)
      .first<EntryJoinRow>(),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM scores WHERE identity_id = ?')
      .bind(row.id)
      .first<{ cnt: number }>(),
  ]);

  return c.json({
    identity: toPublicIdentity(row),
    reviews_given: reviewCnt?.cnt ?? 0,
    entry: myEntryRow
      ? {
          id: myEntryRow.id,
          title: myEntryRow.title,
          summary: myEntryRow.summary,
          doc_markdown: myEntryRow.doc_markdown,
          spell_code: myEntryRow.spell_code || '',
          spell_filename: myEntryRow.spell_filename || '',
          env_manifest: safeParseEnvManifest(myEntryRow.env_manifest),
          review_status: myEntryRow.review_status,
          review_note: myEntryRow.review_note,
          created_at: myEntryRow.created_at,
          updated_at: myEntryRow.updated_at,
        }
      : null,
  });
});

app.post('/auth/preview', async (c) => {
  const body = await c.req.json().catch(() => null);
  const turnstileToken =
    typeof body?.turnstile_token === 'string' ? body.turnstile_token : undefined;
  const ts = await verifyTurnstile(
    c.env,
    turnstileToken,
    c.req.header('CF-Connecting-IP') || null,
  );
  if (!ts.ok) return c.json({ error: ts.error }, 403);

  const secret = typeof body?.secret === 'string' ? body.secret : '';
  const parsed = parsePatternSecretInput(secret);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }
  const derived = await deriveCredentials(parsed.canonical, getContestSalt(c.env));
  const row = await c.env.DB.prepare(
    'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE auth_hash = ?',
  )
    .bind(derived.authHash)
    .first<IdentityRow>();

  if (!row) {
    return c.json({
      exists: false,
      public_sigil_32: derived.publicSigil32,
      vocab_version: VOCAB_VERSION,
    });
  }

  const [myEntryRow, reviewCnt, sessionToken] = await Promise.all([
    c.env.DB.prepare(
      `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32
       FROM entries e JOIN identities i ON i.id = e.identity_id
       WHERE e.identity_id = ?`,
    )
      .bind(row.id)
      .first<EntryJoinRow>(),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM scores WHERE identity_id = ?')
      .bind(row.id)
      .first<{ cnt: number }>(),
    createSessionToken(c.env, row.id, row.auth_hash),
  ]);

  return c.json({
    exists: true,
    public_sigil_32: row.public_sigil_32,
    vocab_version: row.sigil_vocab_ver,
    identity: toPublicIdentity(row),
    session_token: sessionToken,
    reviews_given: reviewCnt?.cnt ?? 0,
    entry: myEntryRow
      ? {
          id: myEntryRow.id,
          title: myEntryRow.title,
          summary: myEntryRow.summary,
          doc_markdown: myEntryRow.doc_markdown,
          spell_code: myEntryRow.spell_code || '',
          spell_filename: myEntryRow.spell_filename || '',
          env_manifest: safeParseEnvManifest(myEntryRow.env_manifest),
          review_status: myEntryRow.review_status,
          review_note: myEntryRow.review_note,
          created_at: myEntryRow.created_at,
          updated_at: myEntryRow.updated_at,
        }
      : null,
  });
});

app.post('/auth/unlock', async (c) => {
  const body = await c.req.json().catch(() => null);
  const turnstileToken =
    typeof body?.turnstile_token === 'string' ? body.turnstile_token : undefined;
  const ts = await verifyTurnstile(
    c.env,
    turnstileToken,
    c.req.header('CF-Connecting-IP') || null,
  );
  if (!ts.ok) return c.json({ error: ts.error }, 403);

  const secret = typeof body?.secret === 'string' ? body.secret : '';
  const auth = await authenticateSecret(c.env, secret);
  if (!auth.ok) {
    return c.json({ error: auth.error }, auth.status);
  }

  const [myEntryRow, reviewCnt, sessionToken] = await Promise.all([
    c.env.DB.prepare(
      `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32
       FROM entries e JOIN identities i ON i.id = e.identity_id
       WHERE e.identity_id = ?`,
    )
      .bind(auth.identity.id)
      .first<EntryJoinRow>(),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM scores WHERE identity_id = ?')
      .bind(auth.identity.id)
      .first<{ cnt: number }>(),
    createSessionToken(c.env, auth.identity.id, auth.authHash),
  ]);

  return c.json({
    identity: toPublicIdentity(auth.identity),
    session_token: sessionToken,
    reviews_given: reviewCnt?.cnt ?? 0,
    entry: myEntryRow
      ? {
          id: myEntryRow.id,
          title: myEntryRow.title,
          summary: myEntryRow.summary,
          doc_markdown: myEntryRow.doc_markdown,
          spell_code: myEntryRow.spell_code || '',
          spell_filename: myEntryRow.spell_filename || '',
          env_manifest: safeParseEnvManifest(myEntryRow.env_manifest),
          review_status: myEntryRow.review_status,
          review_note: myEntryRow.review_note,
          created_at: myEntryRow.created_at,
          updated_at: myEntryRow.updated_at,
        }
      : null,
  });
});

// ============================================================================
// 投稿与改稿
// ============================================================================

const SubmitEntrySchema = z.object({
  secret: z.string().min(1),
  nickname: z.string().trim().max(48, '昵称不超过 48 字').optional().default(''),
  title: z.string().trim().min(1, '请填写作品名称').max(100, '作品名称不超过 100 字'),
  summary: z.string().trim().max(260, '简介不超过 260 字').optional().default(''),
  doc_markdown: z
    .string()
    .trim()
    .min(1, '请上传或填写讲解文档')
    .max(120_000, '文档超出 120,000 字符上限'),
  spell_code: z.string().max(120_000, '法术文件超出 120,000 字符上限').optional().default(''),
  spell_filename: z.string().trim().max(120).optional().default(''),
  env_manifest: EnvManifestSchema.optional(),
  turnstile_token: z.string().optional(),
});

app.put('/entries/mine', async (c) => {
  const { phase } = await getContestState(c.env.DB);
  if (phase !== 'SUBMISSION') {
    const msg =
      phase === 'PREP'
        ? '当前为筹备期，开赛进入投稿期后即可提交作品'
        : '当前已过截稿时间，作品已锁定禁止修改';
    return c.json({ error: msg }, 403);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = SubmitEntrySchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || '投稿表单填写有误';
    return c.json({ error: firstIssue, issues: parsed.error.issues }, 400);
  }

  const ts = await verifyTurnstile(
    c.env,
    parsed.data.turnstile_token,
    c.req.header('CF-Connecting-IP') || null,
  );
  if (!ts.ok) return c.json({ error: ts.error }, 403);

  const parsedSecret = parsePatternSecretInput(parsed.data.secret);
  if (!parsedSecret.ok) return c.json({ error: parsedSecret.error }, 400);

  const derived = await deriveCredentials(parsedSecret.canonical, getContestSalt(c.env));
  let identityRow = await c.env.DB.prepare(
    'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE auth_hash = ?',
  )
    .bind(derived.authHash)
    .first<IdentityRow>();

  const inputNick = parsed.data.nickname.trim();
  if (!identityRow) {
    // 投稿免绑定 QQ：首次提交时自动创建未绑群的选手身份，以公开印记前 6 位作代号
    const nick = inputNick || `#${derived.publicSigil32.slice(0, 6).toUpperCase()}`;
    const insertRes = await c.env.DB.prepare(
      `INSERT INTO identities (openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role)
       VALUES (NULL, ?, ?, ?, ?, 'contestant')`,
    )
      .bind(derived.authHash, derived.publicSigil32, VOCAB_VERSION, nick)
      .run();
    identityRow = await c.env.DB.prepare(
      'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE id = ?',
    )
      .bind(Number(insertRes.meta.last_row_id))
      .first<IdentityRow>();
  } else if (inputNick && !identityRow.openid_hash && inputNick !== identityRow.nickname) {
    await c.env.DB.prepare('UPDATE identities SET nickname = ? WHERE id = ?')
      .bind(inputNick, identityRow.id)
      .run();
    identityRow = { ...identityRow, nickname: inputNick };
  }

  if (!identityRow) {
    return c.json({ error: '创建参赛身份失败，请重试' }, 500);
  }

  const { title, summary, doc_markdown, spell_code, spell_filename, env_manifest } = parsed.data;
  const manifestJson = JSON.stringify(
    env_manifest || {
      is_vanilla: true,
      mc_version: '1.20.1',
      loader: 'Fabric',
      hex_version: '0.11.4',
      addons: [],
      notes: '',
    },
  );
  const nextReviewStatus: ReviewStatus = 'approved';
  const nowIso = new Date().toISOString();

  const existing = await c.env.DB.prepare(
    'SELECT id, review_status FROM entries WHERE identity_id = ?',
  )
    .bind(identityRow.id)
    .first<{ id: number; review_status: ReviewStatus }>();

  let entryId: number;
  if (existing) {
    // 只有原已通过审核的作品才在改稿后保持 approved；pending 或退回状态改稿后一律进入待核验，防止绕过人工审核
    const finalStatus: ReviewStatus =
      existing.review_status === 'approved' ? 'approved' : 'pending';

    await c.env.DB.prepare(
      `UPDATE entries
       SET title = ?, summary = ?, doc_markdown = ?, spell_code = ?, spell_filename = ?, env_manifest = ?, review_status = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        title,
        summary,
        doc_markdown,
        spell_code,
        spell_filename,
        manifestJson,
        finalStatus,
        nowIso,
        existing.id,
      )
      .run();
    entryId = existing.id;
  } else {
    const res = await c.env.DB.prepare(
      `INSERT INTO entries (identity_id, title, summary, doc_markdown, spell_code, spell_filename, env_manifest, review_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        identityRow.id,
        title,
        summary,
        doc_markdown,
        spell_code,
        spell_filename,
        manifestJson,
        nextReviewStatus,
        nowIso,
        nowIso,
      )
      .run();
    entryId = Number(res.meta.last_row_id);
  }

  let newRole: UserRole = identityRow.role;
  if (identityRow.role === 'member') {
    await c.env.DB.prepare(`UPDATE identities SET role = 'contestant' WHERE id = ?`)
      .bind(identityRow.id)
      .run();
    newRole = 'contestant';
    identityRow = { ...identityRow, role: 'contestant' };
  }

  const saved = await c.env.DB.prepare(
    'SELECT id, title, summary, doc_markdown, spell_code, spell_filename, env_manifest, review_status, review_note, created_at, updated_at FROM entries WHERE id = ?',
  )
    .bind(entryId)
    .first<{
      id: number;
      title: string;
      summary: string;
      doc_markdown: string;
      spell_code: string;
      spell_filename: string;
      env_manifest: string;
      review_status: ReviewStatus;
      review_note: string;
      created_at: string;
      updated_at: string;
    }>();

  const sessionToken = await createSessionToken(c.env, identityRow.id, identityRow.auth_hash);

  return c.json({
    ok: true,
    role: newRole,
    identity: toPublicIdentity(identityRow),
    session_token: sessionToken,
    entry: saved
      ? {
          ...saved,
          env_manifest: safeParseEnvManifest(saved.env_manifest),
        }
      : null,
  });
});

// ============================================================================
// 作品广场 & 作品详情
// ============================================================================

async function loadScoreBreakdowns(db: D1Database, entryIds: number[], rules: z.infer<typeof ContestRulesSchema>) {
  if (entryIds.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT s.entry_id, s.identity_id, i.role AS voter_role, s.design_score, s.doc_score
       FROM scores s JOIN identities i ON i.id = s.identity_id`,
    )
    .all<RawScoreRow>();
  return computeAllEntryScores(entryIds, results || [], rules);
}

app.get('/entries', async (c) => {
  const { phase, rules } = await getContestState(c.env.DB);
  const filter = (c.req.query('filter') || 'all').toLowerCase();
  const q = (c.req.query('q') || '').trim().toLowerCase();
  const caller = await tryResolveIdentityFromHeaders(
    c.env,
    c.req.header('X-Hex-Session'),
    c.req.header('X-Hex-Secret'),
  );

  const { results: rows } = await c.env.DB.prepare(
    `SELECT e.id, e.identity_id, e.title, e.summary, e.env_manifest, e.review_status, e.review_note, e.created_at, e.updated_at,
            i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32,
            (SELECT COUNT(*) FROM scores s WHERE s.entry_id = e.id) AS review_count
     FROM entries e
     JOIN identities i ON i.id = e.identity_id
     ORDER BY e.updated_at DESC`,
  ).all<
    Omit<EntryJoinRow, 'doc_markdown'> & { review_count: number }
  >();

  let list = (rows || []).filter((r) => {
    if (phase === 'VOTING' || phase === 'ARCHIVED') {
      return r.review_status === 'approved' || (caller && caller.id === r.identity_id);
    }
    return r.review_status !== 'rejected_addon_timeout' || (caller && caller.id === r.identity_id);
  });

  const approvedIds = (rows || [])
    .filter((r) => r.review_status === 'approved')
    .map((r) => r.id);
  const breakdowns =
    phase === 'ARCHIVED'
      ? await loadScoreBreakdowns(c.env.DB, approvedIds, rules)
      : null;

  const summaries: PublicEntrySummary[] = list
    .map((r) => {
      const envManifest = safeParseEnvManifest(r.env_manifest);
      return {
        id: r.id,
        title: r.title,
        summary: r.summary,
        author_nickname: r.author_nickname,
        author_role: r.author_role,
        public_sigil_32: r.public_sigil_32,
        env_manifest: envManifest,
        review_status: r.review_status,
        review_note: r.review_note,
        review_count: phase === 'VOTING' || phase === 'ARCHIVED' ? r.review_count : 0,
        created_at: r.created_at,
        updated_at: r.updated_at,
        score_breakdown: breakdowns ? breakdowns.get(r.id) ?? null : null,
      };
    })
    .filter((item) => {
      if (filter === 'vanilla' && !item.env_manifest.is_vanilla) return false;
      if (filter === 'addon' && item.env_manifest.is_vanilla) return false;
      if (q) {
        const hay = `${item.title} ${item.summary} ${item.author_nickname} ${item.env_manifest.addons.map((a) => a.name).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  if (phase === 'ARCHIVED') {
    summaries.sort((a, b) => {
      const ra = a.score_breakdown?.rank || 999999;
      const rb = b.score_breakdown?.rank || 999999;
      if (ra !== rb) return ra - rb;
      return b.id - a.id;
    });
  }

  return c.json({
    phase,
    entries: summaries,
  });
});

app.get('/entries/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: '无效的作品 ID' }, 400);
  }

  const { phase, rules } = await getContestState(c.env.DB);
  const caller = await tryResolveIdentityFromHeaders(
    c.env,
    c.req.header('X-Hex-Session'),
    c.req.header('X-Hex-Secret'),
  );

  const row = await c.env.DB.prepare(
    `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32,
            (SELECT COUNT(*) FROM scores s WHERE s.entry_id = e.id) AS review_count
     FROM entries e JOIN identities i ON i.id = e.identity_id
     WHERE e.id = ?`,
  )
    .bind(id)
    .first<EntryJoinRow & { review_count: number }>();

  if (!row) {
    return c.json({ error: '作品不存在' }, 404);
  }

  const isAuthor = Boolean(caller && caller.id === row.identity_id);
  const bodyHidden = (phase === 'PREP' || phase === 'SUBMISSION') && !isAuthor;

  let myScore: PublicEntryDetail['my_score'] = null;
  if (caller) {
    const ms = await c.env.DB.prepare(
      'SELECT design_score, doc_score, comment, updated_at FROM scores WHERE entry_id = ? AND identity_id = ?',
    )
      .bind(id, caller.id)
      .first<{ design_score: number; doc_score: number; comment: string; updated_at: string }>();
    if (ms) myScore = ms;
  }

  let scoreBreakdown = null;
  let publicScores: PublicScoreItem[] | undefined = undefined;
  if (phase === 'ARCHIVED') {
    const { results: approvedRows } = await c.env.DB.prepare(
      `SELECT id FROM entries WHERE review_status = 'approved'`,
    ).all<{ id: number }>();
    const map = await loadScoreBreakdowns(
      c.env.DB,
      (approvedRows || []).map((x) => x.id),
      rules,
    );
    scoreBreakdown = map.get(id) ?? null;

    const { results: scoreRows } = await c.env.DB.prepare(
      `SELECT s.id, i.nickname AS voter_nickname, i.role AS voter_role, i.public_sigil_32 AS voter_sigil_32,
              s.design_score, s.doc_score, s.comment, s.updated_at
       FROM scores s JOIN identities i ON i.id = s.identity_id
       WHERE s.entry_id = ?
       ORDER BY CASE i.role WHEN 'judge' THEN 0 WHEN 'contestant' THEN 1 ELSE 2 END, s.updated_at DESC`,
    )
      .bind(id)
      .all<PublicScoreItem>();
    publicScores = scoreRows || [];
  }

  const detail: PublicEntryDetail = {
    id: row.id,
    title: row.title,
    summary: row.summary,
    author_nickname: row.author_nickname,
    author_role: row.author_role,
    public_sigil_32: row.public_sigil_32,
    env_manifest: safeParseEnvManifest(row.env_manifest),
    review_status: row.review_status,
    review_note: row.review_note,
    review_count: phase === 'VOTING' || phase === 'ARCHIVED' ? row.review_count : 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
    doc_markdown: bodyHidden ? null : row.doc_markdown,
    spell_code: bodyHidden ? null : row.spell_code || '',
    spell_filename: row.spell_filename || '',
    body_hidden: bodyHidden,
    is_author: isAuthor,
    my_score: myScore,
    score_breakdown: scoreBreakdown,
    scores: publicScores,
  };

  return c.json({ phase, entry: detail });
});

// ============================================================================
// 盲评打分（允许选手自评，截评前可覆盖修改）
// ============================================================================

const SubmitScoreSchema = z.object({
  secret: z.string().min(1),
  design_score: z.number().int().min(1, '法术设计分须为 1–10').max(10, '法术设计分须为 1–10'),
  doc_score: z.number().int().min(1, '文档可读性分须为 1–10').max(10, '文档可读性分须为 1–10'),
  comment: z.string().trim().max(500, '短评不超过 500 字').optional().default(''),
  turnstile_token: z.string().optional(),
});

app.post('/entries/:id/score', async (c) => {
  const { phase } = await getContestState(c.env.DB);
  if (phase !== 'VOTING') {
    return c.json({ error: '仅在评议期开放打分与修改评议' }, 403);
  }

  const entryId = Number(c.req.param('id'));
  if (!Number.isInteger(entryId) || entryId <= 0) {
    return c.json({ error: '无效的作品 ID' }, 400);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = SubmitScoreSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '评分参数无效' }, 400);
  }

  const ts = await verifyTurnstile(
    c.env,
    parsed.data.turnstile_token,
    c.req.header('CF-Connecting-IP') || null,
  );
  if (!ts.ok) return c.json({ error: ts.error }, 403);

  const auth = await authenticateSecret(c.env, parsed.data.secret);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);

  // 仅评分要求已绑定 QQ 号
  if (!auth.identity.openid_hash) {
    return c.json(
      {
        error: '参与评议打分需要先绑定 QQ 号',
        require_qq_bind: true,
      },
      403,
    );
  }

  const entry = await c.env.DB.prepare(
    'SELECT id, review_status FROM entries WHERE id = ?',
  )
    .bind(entryId)
    .first<{ id: number; review_status: ReviewStatus }>();

  if (!entry) {
    return c.json({ error: '目标作品不存在' }, 404);
  }
  if (entry.review_status !== 'approved') {
    return c.json({ error: '该作品未通过合规核验，无法打分' }, 403);
  }

  const nowIso = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO scores (entry_id, identity_id, design_score, doc_score, comment, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(entry_id, identity_id) DO UPDATE SET
       design_score = excluded.design_score,
       doc_score = excluded.doc_score,
       comment = excluded.comment,
       updated_at = excluded.updated_at`,
  )
    .bind(
      entryId,
      auth.identity.id,
      parsed.data.design_score,
      parsed.data.doc_score,
      parsed.data.comment,
      nowIso,
    )
    .run();

  const [entryCnt, myCnt] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM scores WHERE entry_id = ?')
      .bind(entryId)
      .first<{ cnt: number }>(),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM scores WHERE identity_id = ?')
      .bind(auth.identity.id)
      .first<{ cnt: number }>(),
  ]);

  return c.json({
    ok: true,
    review_count: entryCnt?.cnt ?? 0,
    my_reviews_given: myCnt?.cnt ?? 0,
    my_score: {
      design_score: parsed.data.design_score,
      doc_score: parsed.data.doc_score,
      comment: parsed.data.comment,
      updated_at: nowIso,
    },
  });
});

// ============================================================================
// 赛后领奖核验（/verify）
// ============================================================================

app.post('/verify', async (c) => {
  const body = await c.req.json().catch(() => null);
  const secret = typeof body?.secret === 'string' ? body.secret : '';
  const turnstileToken = typeof body?.turnstile_token === 'string' ? body.turnstile_token : undefined;

  const ts = await verifyTurnstile(
    c.env,
    turnstileToken,
    c.req.header('CF-Connecting-IP') || null,
  );
  if (!ts.ok) return c.json({ error: ts.error }, 403);

  const auth = await authenticateSecret(c.env, secret);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);

  const { phase, rules } = await getContestState(c.env.DB);
  const myEntry = await c.env.DB.prepare(
    `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32,
            (SELECT COUNT(*) FROM scores s WHERE s.entry_id = e.id) AS review_count
     FROM entries e JOIN identities i ON i.id = e.identity_id
     WHERE e.identity_id = ?`,
  )
    .bind(auth.identity.id)
    .first<EntryJoinRow & { review_count: number }>();

  const myReviews = await c.env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM scores WHERE identity_id = ?',
  )
    .bind(auth.identity.id)
    .first<{ cnt: number }>();

  let scoreBreakdown = null;
  let rank: number | null = null;
  let totalRanked = 0;

  if (phase === 'ARCHIVED') {
    const { results: approvedRows } = await c.env.DB.prepare(
      `SELECT id FROM entries WHERE review_status = 'approved'`,
    ).all<{ id: number }>();
    const ids = (approvedRows || []).map((r) => r.id);
    const map = await loadScoreBreakdowns(c.env.DB, ids, rules);
    totalRanked = [...map.values()].filter((b) => b.rank > 0).length;
    if (myEntry) {
      scoreBreakdown = map.get(myEntry.id) ?? null;
      rank = scoreBreakdown && scoreBreakdown.rank > 0 ? scoreBreakdown.rank : null;
    }
  }

  const reviewsGiven = myReviews?.cnt ?? 0;
  const resp: VerifyResponse = {
    verified: true,
    phase,
    identity: toPublicIdentity(auth.identity),
    entry: myEntry
      ? {
          id: myEntry.id,
          title: myEntry.title,
          summary: myEntry.summary,
          author_nickname: myEntry.author_nickname,
          author_role: myEntry.author_role,
          public_sigil_32: myEntry.public_sigil_32,
          env_manifest: safeParseEnvManifest(myEntry.env_manifest),
          review_status: myEntry.review_status,
          review_note: myEntry.review_note,
          review_count: myEntry.review_count,
          created_at: myEntry.created_at,
          updated_at: myEntry.updated_at,
          score_breakdown: scoreBreakdown,
        }
      : null,
    rank,
    total_ranked: totalRanked,
    score_breakdown: scoreBreakdown,
    reviews_given: reviewsGiven,
    eligible_contestant_voter:
      auth.identity.role !== 'contestant' ||
      rules.min_contestant_reviews <= 0 ||
      reviewsGiven >= rules.min_contestant_reviews,
  };

  return c.json(resp);
});

// ============================================================================
// QQ 机器人内部接口（X-Bot-Secret 鉴权）
// ============================================================================

app.use('/bot/*', async (c, next) => {
  const expected = (c.env.BOT_SHARED_SECRET || '').trim();
  const provided = (c.req.header('X-Bot-Secret') || '').trim();
  if (!expected || !timingSafeEqualStr(provided, expected)) {
    return c.json({ error: 'Bot 鉴权失败' }, 401);
  }
  await next();
});

const BotBindSchema = z.object({
  code: z.string().trim().min(6).max(6),
  group_openid: z.string().trim().min(1),
  user_openid: z.string().trim().min(1),
  nickname: z.string().trim().max(48).optional().default(''),
});

app.post('/bot/bind', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = BotBindSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: '绑定参数格式错误' }, 400);
  }

  const allowedGroups = parseCsvSet(c.env.ALLOWED_GROUP_OPENIDS);
  if (allowedGroups.size > 0 && !allowedGroups.has(parsed.data.group_openid)) {
    return c.json({ error: '仅允许在指定的咒法学主群内完成绑定' }, 403);
  }

  const code = parsed.data.code.toUpperCase();
  const bindRow = await c.env.DB.prepare(
    'SELECT code, auth_hash, public_sigil_32, expires_at, status FROM bind_codes WHERE code = ?',
  )
    .bind(code)
    .first<{
      code: string;
      auth_hash: string;
      public_sigil_32: string;
      expires_at: string;
      status: 'pending' | 'completed';
    }>();

  if (!bindRow) {
    return c.json({ error: '短码不存在或已被清理，请在网页重新生成' }, 404);
  }
  if (bindRow.status === 'completed') {
    return c.json({ error: '该短码已被使用，请勿重复绑定' }, 409);
  }
  if (new Date(bindRow.expires_at).getTime() < Date.now()) {
    return c.json({ error: '短码已超过 5 分钟有效期，请在网页重新生成' }, 410);
  }

  const { phase, rules } = await getContestState(c.env.DB);
  const salt = getContestSalt(c.env);
  const openidHash = await hashOpenId(parsed.data.user_openid, salt);
  const presetJudges = parseCsvSet(c.env.PRESET_JUDGE_OPENIDS);
  const isPresetJudge =
    presetJudges.has(parsed.data.user_openid) || presetJudges.has(openidHash);
  const safeNick =
    parsed.data.nickname.trim() || `咒术师-${openidHash.slice(0, 6).toUpperCase()}`;

  // 检查该 auth_hash 是否已存在（可能是先免绑投稿的选手，或已被他人绑定）
  const existingByAuth = await c.env.DB.prepare(
    'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE auth_hash = ?',
  )
    .bind(bindRow.auth_hash)
    .first<IdentityRow>();

  if (existingByAuth && existingByAuth.openid_hash && existingByAuth.openid_hash !== openidHash) {
    return c.json({ error: '该图案密钥已被其他成员绑定，请更换图案序列' }, 409);
  }

  const existingByOpenId = await c.env.DB.prepare(
    'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE openid_hash = ?',
  )
    .bind(openidHash)
    .first<IdentityRow>();

  let rebound = false;
  let finalIdentity: IdentityRow | null = null;

  if (existingByAuth && !existingByAuth.openid_hash) {
    // 场景：选手先前免绑提交过作品，现在补绑 QQ 群身份以参与评议
    if (existingByOpenId) {
      return c.json(
        {
          error: '该 QQ 账号已绑定了另一组图案密钥，请使用原凭证登录或联系管理员处理。',
        },
        409,
      );
    }
    const claim = await c.env.DB.prepare(
      `UPDATE bind_codes SET status = 'completed' WHERE code = ? AND status = 'pending'`,
    )
      .bind(code)
      .run();
    if (!claim.meta.changes) {
      return c.json({ error: '该短码已被使用，请勿重复绑定' }, 409);
    }
    const nextRole: UserRole = isPresetJudge ? 'judge' : existingByAuth.role;
    const nextNick = existingByAuth.nickname || safeNick;
    await c.env.DB.prepare(
      'UPDATE identities SET openid_hash = ?, nickname = ?, role = ? WHERE id = ?',
    )
      .bind(openidHash, nextNick, nextRole, existingByAuth.id)
      .run();
    finalIdentity = await c.env.DB.prepare(
      'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE id = ?',
    )
      .bind(existingByAuth.id)
      .first<IdentityRow>();
  } else if (existingByOpenId) {
    const canRebind =
      rules.allow_rebind_before_deadline &&
      (phase === 'PREP' || phase === 'SUBMISSION');
    if (!canRebind) {
      return c.json(
        {
          error:
            '该 QQ 账号已绑定过凭证。根据赛事规则一人仅限一凭证，丢失密钥无法找回或重复绑定。',
        },
        409,
      );
    }
    const claim = await c.env.DB.prepare(
      `UPDATE bind_codes SET status = 'completed' WHERE code = ? AND status = 'pending'`,
    )
      .bind(code)
      .run();
    if (!claim.meta.changes) {
      return c.json({ error: '该短码已被使用，请勿重复绑定' }, 409);
    }
    const nextRole: UserRole = isPresetJudge ? 'judge' : existingByOpenId.role;
    await c.env.DB.prepare(
      `UPDATE identities SET auth_hash = ?, public_sigil_32 = ?, sigil_vocab_ver = ?, nickname = ?, role = ? WHERE id = ?`,
    )
      .bind(
        bindRow.auth_hash,
        bindRow.public_sigil_32,
        VOCAB_VERSION,
        safeNick,
        nextRole,
        existingByOpenId.id,
      )
      .run();
    rebound = true;
    finalIdentity = await c.env.DB.prepare(
      'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE id = ?',
    )
      .bind(existingByOpenId.id)
      .first<IdentityRow>();
  } else {
    const claim = await c.env.DB.prepare(
      `UPDATE bind_codes SET status = 'completed' WHERE code = ? AND status = 'pending'`,
    )
      .bind(code)
      .run();
    if (!claim.meta.changes) {
      return c.json({ error: '该短码已被使用，请勿重复绑定' }, 409);
    }
    const initRole: UserRole = isPresetJudge ? 'judge' : 'member';
    const res = await c.env.DB.prepare(
      `INSERT INTO identities (openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        openidHash,
        bindRow.auth_hash,
        bindRow.public_sigil_32,
        VOCAB_VERSION,
        safeNick,
        initRole,
      )
      .run();
    finalIdentity = await c.env.DB.prepare(
      'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE id = ?',
    )
      .bind(Number(res.meta.last_row_id))
      .first<IdentityRow>();
  }

  return c.json({
    ok: true,
    rebound,
    identity: finalIdentity ? toPublicIdentity(finalIdentity) : null,
  });
});

app.get('/bot/contest', async (c) => {
  const { phase, rules } = await getContestState(c.env.DB);
  const [idCnt, entryCnt, approvedCnt] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM identities').first<{ cnt: number }>(),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM entries').first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM entries WHERE review_status = 'approved'`).first<{
      cnt: number;
    }>(),
  ]);
  return c.json({
    phase,
    rules,
    stats: {
      identities: idCnt?.cnt ?? 0,
      entries: entryCnt?.cnt ?? 0,
      approved_entries: approvedCnt?.cnt ?? 0,
    },
  });
});

app.get('/bot/random-entry', async (c) => {
  const { phase, rules } = await getContestState(c.env.DB);
  if (phase !== 'VOTING' && phase !== 'ARCHIVED') {
    return c.json({
      available: false,
      phase,
      message: '当前尚未进入评议期，截稿公开作品后即可使用 /随机作品。',
    });
  }
  const row = await c.env.DB.prepare(
    `SELECT e.id, e.title, e.summary, e.env_manifest, i.nickname AS author_nickname,
            (SELECT COUNT(*) FROM scores s WHERE s.entry_id = e.id) AS review_count
     FROM entries e JOIN identities i ON i.id = e.identity_id
     WHERE e.review_status = 'approved'
     ORDER BY RANDOM() LIMIT 1`,
  ).first<{
    id: number;
    title: string;
    summary: string;
    env_manifest: string;
    author_nickname: string;
    review_count: number;
  }>();

  if (!row) {
    return c.json({
      available: false,
      phase,
      message: '当前暂无已通过核验的公开作品。',
    });
  }

  const envManifest = safeParseEnvManifest(row.env_manifest);
  return c.json({
    available: true,
    phase,
    entry: {
      id: row.id,
      title: row.title,
      summary: row.summary,
      author_nickname: row.author_nickname,
      is_vanilla: envManifest.is_vanilla,
      review_count: row.review_count,
      url: `${rules.site_url.replace(/\/$/, '')}/entries/${row.id}`,
    },
  });
});

app.get('/bot/leaderboard', async (c) => {
  const { phase, rules } = await getContestState(c.env.DB);
  if (phase !== 'ARCHIVED') {
    return c.json({
      available: false,
      phase,
      message: '评议期实行盲评机制，归档揭榜后开放 /榜单 查询。',
    });
  }

  const { results: rows } = await c.env.DB.prepare(
    `SELECT e.id, e.title, i.nickname AS author_nickname, e.env_manifest
     FROM entries e JOIN identities i ON i.id = e.identity_id
     WHERE e.review_status = 'approved'`,
  ).all<{ id: number; title: string; author_nickname: string; env_manifest: string }>();

  const list = rows || [];
  const breakdowns = await loadScoreBreakdowns(
    c.env.DB,
    list.map((r) => r.id),
    rules,
  );

  const ranked = list
    .map((r) => {
      const b = breakdowns.get(r.id);
      return {
        id: r.id,
        title: r.title,
        author_nickname: r.author_nickname,
        is_vanilla: safeParseEnvManifest(r.env_manifest).is_vanilla,
        rank: b?.rank ?? 0,
        final_score: b?.final_score ?? null,
        groups: b?.groups ?? null,
        url: `${rules.site_url.replace(/\/$/, '')}/entries/${r.id}`,
      };
    })
    .filter((x) => x.rank > 0)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 15);

  return c.json({
    available: true,
    phase,
    leaderboard: ranked,
  });
});

// ============================================================================
// 管理员后台接口（X-Admin-Secret 鉴权）
// ============================================================================

app.use('/admin/*', async (c, next) => {
  const expected = (c.env.ADMIN_SECRET || '').trim();
  const provided = (c.req.header('X-Admin-Secret') || '').trim();
  if (!expected || !timingSafeEqualStr(provided, expected)) {
    return c.json({ error: '管理员密钥无效' }, 401);
  }
  await next();
});

app.get('/admin/overview', async (c) => {
  const { phase, rules } = await getContestState(c.env.DB);
  const [{ results: identities }, { results: entries }, { results: scoreRows }] =
    await Promise.all([
      c.env.DB.prepare(
        `SELECT i.id, i.nickname, i.role, (i.openid_hash IS NOT NULL) AS qq_bound, i.public_sigil_32, i.sigil_vocab_ver, i.created_at,
                (SELECT COUNT(*) FROM scores s WHERE s.identity_id = i.id) AS reviews_given
         FROM identities i ORDER BY i.id DESC`,
      ).all<
        Omit<IdentityRow, 'openid_hash' | 'auth_hash'> & { qq_bound: number; reviews_given: number }
      >(),
      c.env.DB.prepare(
        `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32,
                (SELECT COUNT(*) FROM scores s WHERE s.entry_id = e.id) AS review_count
         FROM entries e JOIN identities i ON i.id = e.identity_id
         ORDER BY e.updated_at DESC`,
      ).all<EntryJoinRow & { review_count: number }>(),
      c.env.DB.prepare(
        `SELECT s.entry_id, s.identity_id, i.role AS voter_role, s.design_score, s.doc_score
         FROM scores s JOIN identities i ON i.id = s.identity_id`,
      ).all<RawScoreRow>(),
    ]);

  const entryList = entries || [];
  const breakdowns = computeAllEntryScores(
    entryList.map((e) => e.id),
    scoreRows || [],
    rules,
  );

  return c.json({
    phase,
    rules,
    identities: (identities || []).map((x) => ({ ...x, qq_bound: Boolean(x.qq_bound) })),
    entries: entryList.map((e) => ({
      id: e.id,
      identity_id: e.identity_id,
      title: e.title,
      summary: e.summary,
      author_nickname: e.author_nickname,
      author_role: e.author_role,
      public_sigil_32: e.public_sigil_32,
      env_manifest: safeParseEnvManifest(e.env_manifest),
      review_status: e.review_status,
      review_note: e.review_note,
      review_count: e.review_count,
      created_at: e.created_at,
      updated_at: e.updated_at,
      score_breakdown: breakdowns.get(e.id) ?? null,
    })),
  });
});

const AdminUpdateConfigSchema = z.object({
  phase: z.enum(CONTEST_PHASES as [string, ...string[]]).optional(),
  rules: ContestRulesSchema.partial().optional(),
});

app.patch('/admin/config', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = AdminUpdateConfigSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: '配置参数无效', issues: parsed.error.issues }, 400);
  }

  const current = await getContestState(c.env.DB);
  const nextPhase = (parsed.data.phase || current.phase) as typeof current.phase;
  const nextRules = ContestRulesSchema.parse({
    ...current.rules,
    ...(parsed.data.rules || {}),
    role_weights: {
      ...current.rules.role_weights,
      ...(parsed.data.rules?.role_weights || {}),
    },
    dimension_weights: {
      ...current.rules.dimension_weights,
      ...(parsed.data.rules?.dimension_weights || {}),
    },
  });

  await c.env.DB.prepare(
    `INSERT INTO contest_settings (id, phase, rules_json, updated_at)
     VALUES (1, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(id) DO UPDATE SET
       phase = excluded.phase,
       rules_json = excluded.rules_json,
       updated_at = excluded.updated_at`,
  )
    .bind(nextPhase, JSON.stringify(nextRules))
    .run();

  return c.json({ ok: true, phase: nextPhase, rules: nextRules });
});

const AdminReviewSchema = z.object({
  review_status: z.enum(['pending', 'approved', 'rejected_addon_timeout']),
  review_note: z.string().trim().max(300).optional().default(''),
});

app.patch('/admin/entries/:id/review', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: '无效的作品 ID' }, 400);
  const body = await c.req.json().catch(() => null);
  const parsed = AdminReviewSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: '审核参数无效' }, 400);

  const res = await c.env.DB.prepare(
    'UPDATE entries SET review_status = ?, review_note = ? WHERE id = ?',
  )
    .bind(parsed.data.review_status, parsed.data.review_note, id)
    .run();

  if (!res.meta.changes) return c.json({ error: '作品不存在' }, 404);
  return c.json({ ok: true });
});

const AdminRoleSchema = z.object({
  role: z.enum(['member', 'contestant', 'judge']),
});

app.patch('/admin/identities/:id/role', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: '无效的身份 ID' }, 400);
  const body = await c.req.json().catch(() => null);
  const parsed = AdminRoleSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: '角色参数无效' }, 400);

  const res = await c.env.DB.prepare('UPDATE identities SET role = ? WHERE id = ?')
    .bind(parsed.data.role, id)
    .run();

  if (!res.meta.changes) return c.json({ error: '身份不存在' }, 404);
  return c.json({ ok: true });
});

app.get('/admin/export', async (c) => {
  const { rules } = await getContestState(c.env.DB);
  const { results: entries } = await c.env.DB.prepare(
    `SELECT e.*, i.nickname AS author_nickname, i.role AS author_role, i.public_sigil_32
     FROM entries e JOIN identities i ON i.id = e.identity_id
     WHERE e.review_status = 'approved'
     ORDER BY e.id ASC`,
  ).all<EntryJoinRow>();

  const list = entries || [];
  const breakdowns = await loadScoreBreakdowns(
    c.env.DB,
    list.map((e) => e.id),
    rules,
  );

  const files = list.map((e) => {
    const manifest = safeParseEnvManifest(e.env_manifest);
    const b = breakdowns.get(e.id);
    const slug = slugifyEntry(e.title, e.id);
    const dateStr = e.created_at.slice(0, 10);
    const envLines = manifest.is_vanilla
      ? `- 运行环境：Minecraft ${manifest.mc_version} (${manifest.loader}) · 纯原版 Hex Casting ${manifest.hex_version || '0.11.4'}`
      : [
          `- 运行环境：Minecraft ${manifest.mc_version} (${manifest.loader}) · Hex Casting ${manifest.hex_version || '0.11.4'}`,
          ...manifest.addons.map(
            (a) => `  - 附属：${a.name} \`${a.version}\` ([发布页](${a.release_url}))`,
          ),
        ].join('\n');

    const safeYaml = (v: string) => JSON.stringify(v.replace(/\r?\n/g, ' ').trim());
    const frontmatter = [
      '---',
      `title: ${safeYaml(e.title)}`,
      `author: ${safeYaml(e.author_nickname)}`,
      `date: ${dateStr}`,
      `description: ${safeYaml(e.summary || `${rules.edition} 参赛作品：${e.title}`)}`,
      `hexathon_edition: ${safeYaml(rules.edition)}`,
      `hexathon_rank: ${b?.rank ?? 0}`,
      `hexathon_score: ${b?.final_score ?? 'null'}`,
      `public_sigil_32: ${safeYaml(e.public_sigil_32)}`,
      '---',
    ].join('\n');

    let spellAppendix = '';
    if (e.spell_code?.trim()) {
      const cleanSpell = e.spell_code.trim();
      const maxTicks = Math.max(
        3,
        ...Array.from(cleanSpell.matchAll(/`+/g), (m) => m[0].length + 1),
      );
      const fence = '`'.repeat(maxTicks);
      const safeName = e.spell_filename
        ? e.spell_filename.replace(/[\r\n()（）]/g, '')
        : '';
      spellAppendix = `\n\n## 附：法术源码${safeName ? `（${safeName}）` : ''}\n\n${fence}hex\n${cleanSpell}\n${fence}\n`;
    }
    const content = `${frontmatter}\n\n> ${rules.edition}（主题：${rules.theme}）收录作品${b?.rank ? ` · 第 ${b.rank} 名` : ''}\n\n${e.doc_markdown.trim()}${spellAppendix}\n`;
    return {
      id: e.id,
      slug,
      filename: `${slug}.md`,
      title: e.title,
      author: e.author_nickname,
      rank: b?.rank ?? 0,
      spell_filename: e.spell_filename || '',
      spell_code: e.spell_code || '',
      content,
    };
  });

  return c.json({
    edition: rules.edition,
    exported_at: new Date().toISOString(),
    count: files.length,
    files,
  });
});

export const onRequest = handle(app);
