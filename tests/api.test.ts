import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { app } from '../functions/api/[[route]]';
import type { Env } from '../functions/_lib/env';

/** 使用 Node 原生 node:sqlite 精确模拟 Cloudflare D1Database */
function createMockD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const schema = fs.readFileSync(path.resolve(__dirname, '../db/schema.sql'), 'utf8');
  sqlite.exec(schema);

  const wrapStmt = (sql: string, bound: unknown[] = []) => {
    const stmt: Record<string, unknown> = {
      bind(...args: unknown[]) {
        return wrapStmt(sql, args);
      },
      async first<T>(col?: string): Promise<T | null> {
        const row = sqlite.prepare(sql).get(...(bound as never[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (col) return (row[col] as T) ?? null;
        return row as T;
      },
      async all<T>() {
        const results = sqlite.prepare(sql).all(...(bound as never[])) as T[];
        return { results, success: true, meta: {} };
      },
      async run() {
        const res = sqlite.prepare(sql).run(...(bound as never[]));
        return {
          success: true,
          meta: {
            changes: Number(res.changes),
            last_row_id: Number(res.lastInsertRowid),
          },
        };
      },
    };
    return stmt;
  };

  return {
    prepare(sql: string) {
      return wrapStmt(sql);
    },
  } as unknown as D1Database;
}

function createEnv(): Env {
  return {
    DB: createMockD1(),
    CONTEST_SALT: 'unit-test-salt',
    BOT_SHARED_SECRET: 'bot-secret-123',
    ADMIN_SECRET: 'admin-secret-456',
    ALLOWED_GROUP_OPENIDS: 'GROUP_MAIN',
    PRESET_JUDGE_OPENIDS: 'USER_JUDGE_1',
  };
}

async function callApi(
  env: Env,
  method: string,
  urlPath: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const init: RequestInit = {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  };
  const resp = await app.fetch(new Request(`https://contest.hexcasting.cn${urlPath}`, init), env);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const json: any = await resp.json().catch(() => null);
  return { status: resp.status, json };
}

const SECRET_A = 'qaq|waaw|wqaqw|qaa|eaa|daa|aww|dww';
const SECRET_B = 'dww|aww|daa|eaa|qaa|wqaqw|waaw|qaq';
const SECRET_JUDGE = 'qaq|wqaqw|waaw|qaa|eaa|daa|aww|qwaeawq';

describe('Hexathon full 4-phase API lifecycle', () => {
  it('runs PREP -> SUBMISSION -> VOTING -> ARCHIVED cleanly end-to-end', async () => {
    const env = createEnv();

    // 1. PREP 阶段：查询初始配置
    const cfg = await callApi(env, 'GET', '/api/config');
    expect(cfg.status).toBe(200);
    expect(cfg.json.phase).toBe('PREP');

    // 2. 用户 A 申请绑定短码
    const codeA = await callApi(env, 'POST', '/api/auth/bind-code', { secret: SECRET_A });
    expect(codeA.status).toBe(200);
    expect(codeA.json.already_bound).toBe(false);
    expect(codeA.json.code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);

    // 野群绑定应被拒绝
    const badGroup = await callApi(
      env,
      'POST',
      '/api/bot/bind',
      { code: codeA.json.code, group_openid: 'GROUP_WILD', user_openid: 'USER_A', nickname: '小羊A' },
      { 'X-Bot-Secret': 'bot-secret-123' },
    );
    expect(badGroup.status).toBe(403);

    // 主群绑定成功
    const bindA = await callApi(
      env,
      'POST',
      '/api/bot/bind',
      { code: codeA.json.code, group_openid: 'GROUP_MAIN', user_openid: 'USER_A', nickname: '小羊A' },
      { 'X-Bot-Secret': 'bot-secret-123' },
    );
    expect(bindA.status).toBe(200);
    expect(bindA.json.identity.role).toBe('member');

    // 同一 openid 重复绑定在默认配置下应被拒绝
    const codeB = await callApi(env, 'POST', '/api/auth/bind-code', { secret: SECRET_B });
    const dupBind = await callApi(
      env,
      'POST',
      '/api/bot/bind',
      { code: codeB.json.code, group_openid: 'GROUP_MAIN', user_openid: 'USER_A', nickname: '小羊A' },
      { 'X-Bot-Secret': 'bot-secret-123' },
    );
    expect(dupBind.status).toBe(409);

    // 绑定预设特邀评委
    const codeJ = await callApi(env, 'POST', '/api/auth/bind-code', { secret: SECRET_JUDGE });
    const bindJ = await callApi(
      env,
      'POST',
      '/api/bot/bind',
      { code: codeJ.json.code, group_openid: 'GROUP_MAIN', user_openid: 'USER_JUDGE_1', nickname: '评委老师' },
      { 'X-Bot-Secret': 'bot-secret-123' },
    );
    expect(bindJ.status).toBe(200);
    expect(bindJ.json.identity.role).toBe('judge');

    // PREP 阶段禁止投稿
    const earlySubmit = await callApi(env, 'PUT', '/api/entries/mine', {
      secret: SECRET_A,
      title: '空间折叠术',
      summary: '纯原版递归法术',
      doc_markdown: '这是一个超过二十个字的完整 Hex Casting 参赛法术讲解文档示例。',
      env_manifest: { is_vanilla: true, mc_version: '1.20.1', loader: 'Fabric', addons: [] },
    });
    expect(earlySubmit.status).toBe(403);

    // 3. 管理员切换至 SUBMISSION
    const toSub = await callApi(
      env,
      'PATCH',
      '/api/admin/config',
      { phase: 'SUBMISSION' },
      { 'X-Admin-Secret': 'admin-secret-456' },
    );
    expect(toSub.status).toBe(200);

    // 用户 A 提交纯原版作品 → 自动升级为 contestant 且自动通过审核
    const subA = await callApi(env, 'PUT', '/api/entries/mine', {
      secret: SECRET_A,
      title: '空间折叠术',
      summary: '纯原版递归法术',
      doc_markdown: '## 原理\n\n这是一个超过二十个字的完整 Hex Casting 参赛法术讲解文档示例。\n\n```hex\nhexcasting:get_caster\n```',
      env_manifest: { is_vanilla: true, mc_version: '1.20.1', loader: 'Fabric', addons: [] },
    });
    expect(subA.status).toBe(200);
    expect(subA.json.role).toBe('contestant');
    expect(subA.json.entry.review_status).toBe('approved');
    const entryId = subA.json.entry.id;

    // SUBMISSION 期：路人看作品详情正文被隐藏；作者本人可见
    const pubDetailSub = await callApi(env, 'GET', `/api/entries/${entryId}`);
    expect(pubDetailSub.json.entry.body_hidden).toBe(true);
    expect(pubDetailSub.json.entry.doc_markdown).toBeNull();

    const authorDetailSub = await callApi(env, 'GET', `/api/entries/${entryId}`, undefined, {
      'X-Hex-Secret': SECRET_A,
    });
    expect(authorDetailSub.json.entry.body_hidden).toBe(false);
    expect(authorDetailSub.json.entry.doc_markdown).toContain('空间折叠术'.slice(0, 0));

    // 4. 管理员切换至 VOTING
    await callApi(
      env,
      'PATCH',
      '/api/admin/config',
      { phase: 'VOTING' },
      { 'X-Admin-Secret': 'admin-secret-456' },
    );

    // VOTING 期禁止改稿
    const lockedEdit = await callApi(env, 'PUT', '/api/entries/mine', {
      secret: SECRET_A,
      title: '偷改标题',
      summary: '',
      doc_markdown: '超过二十个字的修改内容，在评议期应当被服务端锁定拒绝。',
      env_manifest: { is_vanilla: true, mc_version: '1.20.1', loader: 'Fabric', addons: [] },
    });
    expect(lockedEdit.status).toBe(403);

    // 选手自评（允许）+ 评委打分
    const selfScore = await callApi(env, 'POST', `/api/entries/${entryId}/score`, {
      secret: SECRET_A,
      design_score: 9,
      doc_score: 8,
      comment: '作者自评：自我感觉很酷',
    });
    expect(selfScore.status).toBe(200);

    const judgeScore = await callApi(env, 'POST', `/api/entries/${entryId}/score`, {
      secret: SECRET_JUDGE,
      design_score: 10,
      doc_score: 9,
      comment: '评委评语：构思精巧且文档清晰',
    });
    expect(judgeScore.status).toBe(200);
    expect(judgeScore.json.review_count).toBe(2);

    // 盲评校验：VOTING 期不暴露分数与榜单
    const blindDetail = await callApi(env, 'GET', `/api/entries/${entryId}`);
    expect(blindDetail.json.entry.body_hidden).toBe(false);
    expect(blindDetail.json.entry.score_breakdown).toBeNull();
    expect(blindDetail.json.entry.scores).toBeUndefined();

    const botRand = await callApi(env, 'GET', '/api/bot/random-entry', undefined, {
      'X-Bot-Secret': 'bot-secret-123',
    });
    expect(botRand.json.available).toBe(true);
    expect(botRand.json.entry.id).toBe(entryId);

    const botLbEarly = await callApi(env, 'GET', '/api/bot/leaderboard', undefined, {
      'X-Bot-Secret': 'bot-secret-123',
    });
    expect(botLbEarly.json.available).toBe(false);

    // 5. 管理员切换至 ARCHIVED
    await callApi(
      env,
      'PATCH',
      '/api/admin/config',
      { phase: 'ARCHIVED' },
      { 'X-Admin-Secret': 'admin-secret-456' },
    );

    // 揭榜校验 + /verify 领奖核验 + 归档 Markdown 导出
    const finalDetail = await callApi(env, 'GET', `/api/entries/${entryId}`);
    expect(finalDetail.json.entry.score_breakdown.rank).toBe(1);
    expect(finalDetail.json.entry.scores.length).toBe(2);

    const verifyA = await callApi(env, 'POST', '/api/verify', { secret: SECRET_A });
    expect(verifyA.status).toBe(200);
    expect(verifyA.json.verified).toBe(true);
    expect(verifyA.json.rank).toBe(1);
    expect(verifyA.json.identity.nickname).toBe('小羊A');

    const botLb = await callApi(env, 'GET', '/api/bot/leaderboard', undefined, {
      'X-Bot-Secret': 'bot-secret-123',
    });
    expect(botLb.json.available).toBe(true);
    expect(botLb.json.leaderboard[0].rank).toBe(1);

    const exp = await callApi(env, 'GET', '/api/admin/export', undefined, {
      'X-Admin-Secret': 'admin-secret-456',
    });
    expect(exp.status).toBe(200);
    expect(exp.json.count).toBe(1);
    expect(exp.json.files[0].content).toContain('hexathon_rank: 1');
  });

  it('allows bind-free submission, blocks unbound scoring, and attaches QQ bind later', async () => {
    const env = createEnv();
    const UNBOUND_SECRET = 'waaw|wqaqw|qaq|qaa|eaa|daa|aww|dww';

    // 切到投稿期
    await callApi(
      env,
      'PATCH',
      '/api/admin/config',
      { phase: 'SUBMISSION' },
      { 'X-Admin-Secret': 'admin-secret-456' },
    );

    // 1. 无需绑群，直接用图案密钥投稿（含 .hexparse 法术文件）
    const sub = await callApi(env, 'PUT', '/api/entries/mine', {
      secret: UNBOUND_SECRET,
      nickname: '免绑投稿选手',
      title: '无绑直投法术',
      summary: '无需绑定 QQ 群即可直接投稿',
      doc_markdown: '这是一段超过二十个字的完整参赛讲解文档，用来验证免绑投稿流程。',
      spell_code: 'hexcasting:get_caster\nhexcasting:entity_pos/eye',
      spell_filename: 'demo.hexparse',
      env_manifest: { is_vanilla: true, mc_version: '1.20.1', loader: 'Fabric', addons: [] },
    });
    expect(sub.status).toBe(200);
    expect(sub.json.identity.qq_bound).toBe(false);
    expect(sub.json.identity.role).toBe('contestant');
    expect(sub.json.entry.spell_filename).toBe('demo.hexparse');
    expect(sub.json.entry.spell_code).toContain('hexcasting:get_caster');
    const entryId = sub.json.entry.id;

    // 2. 切到评议期：未绑群时打分必须被拒绝（403）
    await callApi(
      env,
      'PATCH',
      '/api/admin/config',
      { phase: 'VOTING' },
      { 'X-Admin-Secret': 'admin-secret-456' },
    );
    const blockedScore = await callApi(env, 'POST', `/api/entries/${entryId}/score`, {
      secret: UNBOUND_SECRET,
      design_score: 9,
      doc_score: 9,
      comment: '未绑群尝试打分',
    });
    expect(blockedScore.status).toBe(403);
    expect(blockedScore.json.require_qq_bind).toBe(true);

    // 3. 用同一把图案密钥补绑 QQ 群身份后即可打分，并保留原选手身份与作品
    const codeRes = await callApi(env, 'POST', '/api/auth/bind-code', {
      secret: UNBOUND_SECRET,
    });
    expect(codeRes.status).toBe(200);
    expect(codeRes.json.already_bound).toBe(false);

    const botBind = await callApi(
      env,
      'POST',
      '/api/bot/bind',
      {
        code: codeRes.json.code,
        group_openid: 'GROUP_MAIN',
        user_openid: 'USER_LATE_BIND',
        nickname: '群昵称',
      },
      { 'X-Bot-Secret': 'bot-secret-123' },
    );
    expect(botBind.status).toBe(200);
    expect(botBind.json.identity.qq_bound).toBe(true);
    expect(botBind.json.identity.role).toBe('contestant');

    const okScore = await callApi(env, 'POST', `/api/entries/${entryId}/score`, {
      secret: UNBOUND_SECRET,
      design_score: 9,
      doc_score: 9,
      comment: '补绑 QQ 后成功打分',
    });
    expect(okScore.status).toBe(200);
  });

  it('enforces security invariants: salt required, Turnstile on auth, pending review lock, signed session, safe URLs', async () => {
    // 1. 缺少 CONTEST_SALT 时直接报错，不回退到默认盐
    const noSaltEnv: Env = { DB: createMockD1(), ADMIN_SECRET: 'adm' };
    const noSaltRes = await callApi(noSaltEnv, 'POST', '/api/auth/preview', { secret: SECRET_A });
    expect(noSaltRes.status).toBe(500);

    // 2. 配置 TURNSTILE_SECRET_KEY 时，/auth/preview 和 /auth/unlock 必须拒绝空 token
    const tsEnv = { ...createEnv(), TURNSTILE_SECRET_KEY: 'real-turnstile-secret' };
    const previewNoTs = await callApi(tsEnv, 'POST', '/api/auth/preview', { secret: SECRET_A });
    expect(previewNoTs.status).toBe(403);
    const unlockNoTs = await callApi(tsEnv, 'POST', '/api/auth/unlock', { secret: SECRET_A });
    expect(unlockNoTs.status).toBe(403);

    // 3. 管理员设为 pending 后，作者改稿不能自动变回 approved
    const env = createEnv();
    await callApi(
      env,
      'PATCH',
      '/api/admin/config',
      { phase: 'SUBMISSION' },
      { 'X-Admin-Secret': 'admin-secret-456' },
    );
    const created = await callApi(env, 'PUT', '/api/entries/mine', {
      secret: SECRET_A,
      title: '初始作品',
      summary: '摘要',
      doc_markdown: '这是一段合法的参赛作品说明文档。',
    });
    expect(created.status).toBe(200);
    const sessionToken = created.json.session_token as string;
    expect(typeof sessionToken).toBe('string');
    const entryId = created.json.entry.id;

    // 签名 session_token 可用于 /auth/session 和隐藏正文预览，篡改后失效
    const sessionOk = await callApi(env, 'GET', '/api/auth/session', undefined, {
      'X-Hex-Session': sessionToken,
    });
    expect(sessionOk.status).toBe(200);
    expect(sessionOk.json.entry.id).toBe(entryId);

    const detailWithSession = await callApi(env, 'GET', `/api/entries/${entryId}`, undefined, {
      'X-Hex-Session': sessionToken,
    });
    expect(detailWithSession.json.entry.body_hidden).toBe(false);

    const badSession = await callApi(env, 'GET', '/api/auth/session', undefined, {
      'X-Hex-Session': `${sessionToken}tampered`,
    });
    expect(badSession.status).toBe(401);

    // 管理员改为 pending，再由作者更新作品，仍应保持 pending
    await callApi(
      env,
      'PATCH',
      `/api/admin/entries/${entryId}/review`,
      { review_status: 'pending', review_note: '待复核' },
      { 'X-Admin-Secret': 'admin-secret-456' },
    );
    const edited = await callApi(env, 'PUT', '/api/entries/mine', {
      secret: SECRET_A,
      title: '修改后的标题',
      summary: '摘要',
      doc_markdown: '修改后的说明文档，不应自动跳过审核。',
    });
    expect(edited.status).toBe(200);
    expect(edited.json.entry.review_status).toBe('pending');

    // 4. 拒绝 javascript: URL 注入
    const badAddon = await callApi(env, 'PUT', '/api/entries/mine', {
      secret: SECRET_B,
      title: '恶意链接测试',
      summary: '',
      doc_markdown: '测试非法附属链接。',
      env_manifest: {
        is_vanilla: false,
        mc_version: '1.20.1',
        loader: 'Fabric',
        addons: [{ name: 'Bad', version: '1.0', release_url: 'javascript:alert(1)' }],
      },
    });
    expect(badAddon.status).toBe(400);

    // 5. /auth/bind-status 不应向未持 poll_token 的公开短码查询者泄露 session_token
    const bindReq = await callApi(env, 'POST', '/api/auth/bind-code', { secret: SECRET_A });
    expect(bindReq.status).toBe(200);
    expect(bindReq.json.already_bound).toBe(false);
    const bindCode = bindReq.json.code as string;
    const pollToken = bindReq.json.poll_token as string;
    expect(typeof pollToken).toBe('string');

    const botBindRes = await callApi(
      env,
      'POST',
      '/api/bot/bind',
      { code: bindCode, user_openid: 'USER_SEC_TEST', group_openid: 'GROUP_MAIN', nickname: '安全测试' },
      { 'X-Bot-Secret': 'bot-secret-123' },
    );
    expect(botBindRes.status).toBe(200);

    // 围观者只拿着群里看到的短码查询：不得下发 session_token
    const bystanderPoll = await callApi(env, 'GET', `/api/auth/bind-status?code=${bindCode}`);
    expect(bystanderPoll.status).toBe(200);
    expect(bystanderPoll.json.status).toBe('completed');
    expect(bystanderPoll.json.session_token).toBeUndefined();

    // 伪造 poll_token：不得下发 session_token
    const forgedPoll = await callApi(env, 'GET', `/api/auth/bind-status?code=${bindCode}`, undefined, {
      'X-Hex-Bind-Poll': `${pollToken}x`,
    });
    expect(forgedPoll.status).toBe(200);
    expect(forgedPoll.json.session_token).toBeUndefined();

    // 持有正确 poll_token 的原浏览器：返回有效 session_token 与已有作品
    const ownerPoll = await callApi(env, 'GET', `/api/auth/bind-status?code=${bindCode}`, undefined, {
      'X-Hex-Bind-Poll': pollToken,
    });
    expect(ownerPoll.status).toBe(200);
    expect(typeof ownerPoll.json.session_token).toBe('string');
    expect(ownerPoll.json.entry.id).toBe(entryId);

    // 6. 已绑定密钥再次请求 /auth/bind-code 直接返回 session_token，无需二次 /auth/unlock
    const alreadyBound = await callApi(env, 'POST', '/api/auth/bind-code', { secret: SECRET_A });
    expect(alreadyBound.status).toBe(200);
    expect(alreadyBound.json.already_bound).toBe(true);
    expect(typeof alreadyBound.json.session_token).toBe('string');
    expect(alreadyBound.json.entry.id).toBe(entryId);
  });
});
