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

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function getSessionHmacKey(env: Env): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const material = `hexathon-session:${getContestSalt(env)}:${(env.BOT_SHARED_SECRET || '').trim()}:${(env.ADMIN_SECRET || '').trim()}`;
  const keyBytes = await globalThis.crypto.subtle.digest('SHA-256', enc.encode(material));
  return globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/** 签发短期会话令牌（避免刷新页面时重复跑 PBKDF2 或绕过 Turnstile） */
export async function createSessionToken(
  env: Env,
  identityId: number,
  authHash: string,
): Promise<string> {
  const enc = new TextEncoder();
  const payload = JSON.stringify({
    id: identityId,
    ah: authHash.slice(0, 32),
    exp: Date.now() + SESSION_TTL_MS,
  });
  const payloadB64 = toBase64Url(enc.encode(payload));
  const key = await getSessionHmacKey(env);
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

/** 签发仅限发起绑定浏览器持有的轮询凭证，防止群内围观者凭公开短码换取 session_token */
export async function createBindPollToken(
  env: Env,
  code: string,
  authHash: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await getSessionHmacKey(env);
  const sig = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(`bind-poll:${code}:${authHash}`),
  );
  return toBase64Url(new Uint8Array(sig));
}

export async function verifyBindPollToken(
  env: Env,
  token: string | undefined,
  code: string,
  authHash: string,
): Promise<boolean> {
  if (!token || !token.trim()) return false;
  const sigBytes = fromBase64Url(token.trim());
  if (!sigBytes) return false;
  try {
    const key = await getSessionHmacKey(env);
    return await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes as BufferSource,
      new TextEncoder().encode(`bind-poll:${code}:${authHash}`),
    );
  } catch {
    return false;
  }
}

export async function verifySessionToken(
  env: Env,
  token: string | undefined,
): Promise<IdentityRow | null> {
  if (!token || !token.trim()) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const sigBytes = fromBase64Url(sigB64);
  const payloadBytes = fromBase64Url(payloadB64);
  if (!sigBytes || !payloadBytes) return null;

  try {
    const key = await getSessionHmacKey(env);
    const valid = await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes as BufferSource,
      new TextEncoder().encode(payloadB64),
    );
    if (!valid) return null;
    const data = JSON.parse(new TextDecoder().decode(payloadBytes)) as {
      id?: unknown;
      ah?: unknown;
      exp?: unknown;
    };
    if (
      typeof data.id !== 'number' ||
      !Number.isInteger(data.id) ||
      typeof data.ah !== 'string' ||
      typeof data.exp !== 'number' ||
      data.exp < Date.now()
    ) {
      return null;
    }
    const row = await env.DB.prepare(
      'SELECT id, openid_hash, auth_hash, public_sigil_32, sigil_vocab_ver, nickname, role, created_at FROM identities WHERE id = ?',
    )
      .bind(data.id)
      .first<IdentityRow>();
    if (!row || !row.auth_hash.startsWith(data.ah)) return null;
    return row;
  } catch {
    return null;
  }
}

export async function tryResolveIdentityFromHeaders(
  env: Env,
  sessionToken: string | undefined,
  headerSecret: string | undefined,
): Promise<IdentityRow | null> {
  const fromToken = await verifySessionToken(env, sessionToken);
  if (fromToken) return fromToken;
  return tryResolveIdentityFromHeader(env, headerSecret);
}

export function slugifyEntry(title: string, id: number): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `hexathon-${id}${ascii ? `-${ascii}` : ''}`;
}
