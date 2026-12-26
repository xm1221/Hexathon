import {
  ContestRulesSchema,
  type ContestPhase,
  type ContestRules,
  type EnvManifest,
  type PublicIdentity,
  type ReviewStatus,
  type UserRole,
} from '../../src/shared/types';
import {
  deriveCredentials,
  parsePatternSecretInput,
} from '../../src/shared/patternAuth';
import { getContestSalt, type Env } from './env';

export interface IdentityRow {
  id: number;
  openid_hash: string | null;
  auth_hash: string;
  public_sigil_32: string;
  sigil_vocab_ver: string;
  nickname: string;
  role: UserRole;
  created_at: string;
}

export interface EntryJoinRow {
  id: number;
  identity_id: number;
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
  author_nickname: string;
  author_role: UserRole;
  public_sigil_32: string;
}

const BIND_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function generateBindCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += BIND_CODE_ALPHABET[bytes[i] % BIND_CODE_ALPHABET.length];
  }
  return out;
}

export function toPublicIdentity(row: IdentityRow): PublicIdentity {
  return {
    id: row.id,
    nickname: row.nickname,
    role: row.role,
    qq_bound: Boolean(row.openid_hash),
    public_sigil_32: row.public_sigil_32,
    sigil_vocab_ver: row.sigil_vocab_ver,
    created_at: row.created_at,
  };
}

export function safeParseEnvManifest(raw: string): EnvManifest {
  try {
    return JSON.parse(raw) as EnvManifest;
  } catch {
    return {
      is_vanilla: true,
      mc_version: '1.20.1',
      loader: 'Fabric',
      hex_version: '0.11.4',
      addons: [],
      notes: '',
    };
  }
}

export async function getContestState(
  db: D1Database,
): Promise<{ phase: ContestPhase; rules: ContestRules }> {
  const row = await db
    .prepare('SELECT phase, rules_json FROM contest_settings WHERE id = 1')
    .first<{ phase: ContestPhase; rules_json: string }>();

  if (!row) {
    const defaults = ContestRulesSchema.parse({});
    await db
      .prepare(
        `INSERT OR IGNORE INTO contest_settings (id, phase, rules_json) VALUES (1, 'PREP', ?)`,
      )
      .bind(JSON.stringify(defaults))
      .run();
    return { phase: 'PREP', rules: defaults };
  }

  let parsedRules = ContestRulesSchema.parse({});
  try {
    parsedRules = ContestRulesSchema.parse(JSON.parse(row.rules_json));
  } catch {
    // 回退到默认配置
  }
  return { phase: row.phase, rules: parsedRules };
}

export async function verifyTurnstile(
  env: Env,
  token: string | undefined,
  remoteIp: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const secret = (env.TURNSTILE_SECRET_KEY || '').trim();
  if (!secret) {
    // 本地未配置 Turnstile 密钥时自动放行，便于本地联调与自动化测试
    return { ok: true };
  }
  if (!token || !token.trim()) {
    return { ok: false, error: '请先完成人机验证（Turnstile）' };
  }
  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token.trim());
    if (remoteIp) form.set('remoteip', remoteIp);
    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    });
    const data = (await resp.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!data.success) {
      return {
        ok: false,
        error: `人机验证未通过（${(data['error-codes'] || ['unknown']).join(', ')}）`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: '人机验证服务暂时不可用，请稍后重试' };
  }
}

/** 校验私钥复杂度、单向派生 auth_hash 并查找身份，全程不记录/不持久化私钥原文 */
export async function authenticateSecret(
  env: Env,
  rawSecret: string | undefined,
): Promise<
  | { ok: true; identity: IdentityRow; authHash: string; publicSigil32: string }
  | { ok: false; status: 400 | 401; error: string }
> {
  const parsed = parsePatternSecretInput(rawSecret || '');
  if (!parsed.ok) {
    return { ok: false, status: 400, error: parsed.error };
  }
  const derived = await deriveCredentials(parsed.canonical, getContestSalt(env));
  const row = await env.DB.prepare(
    'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE auth_hash = ?',
  )
    .bind(derived.authHash)
    .first<IdentityRow>();

  if (!row) {
    return {
      ok: false,
      status: 401,
      error: '未找到该图案密钥对应的参赛记录，请确认密钥无误或先提交作品/绑定群身份',
    };
  }
  return {
    ok: true,
    identity: row,
    authHash: derived.authHash,
    publicSigil32: derived.publicSigil32,
  };
}

export async function tryResolveIdentityFromHeader(
  env: Env,
  headerSecret: string | undefined,
): Promise<IdentityRow | null> {
  if (!headerSecret || !headerSecret.trim()) return null;
  const auth = await authenticateSecret(env, headerSecret);
  return auth.ok ? auth.identity : null;
}

export function slugifyEntry(title: string, id: number): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `hexathon-${id}${ascii ? `-${ascii}` : ''}`;
}
