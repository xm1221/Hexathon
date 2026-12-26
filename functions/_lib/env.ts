export interface Env {
  DB: D1Database;
  CONTEST_SALT?: string;
  BOT_SHARED_SECRET?: string;
  ADMIN_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  VITE_TURNSTILE_SITE_KEY?: string;
  ALLOWED_GROUP_OPENIDS?: string;
  PRESET_JUDGE_OPENIDS?: string;
}

export function getContestSalt(env: Env): string {
  const salt = (env.CONTEST_SALT || '').trim();
  if (!salt) {
    throw new Error('缺少 CONTEST_SALT 环境变量，拒绝使用默认盐值');
  }
  return salt;
}

export function parseCsvSet(raw?: string): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[\s,，;]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/** 常量时间字符串比较，避免密钥校验时序泄露 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length || ab.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}
