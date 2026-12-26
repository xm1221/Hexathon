/**
 * 图案凭证解析、合法性校验、规范化（Canonicalization）与单向派生（同构：浏览器 & Cloudflare Workers 共用）
 *
 * 复杂度底线（前后端同校验）：
 * - 长度：8–32 个图案
 * - 去重后至少 6 个不同图案
 * - 每个图案均为合法六边形无重叠边角序列，且仅含 q / w / e / a / d（禁止 180° 回退 s）
 */

const HEX_DIRS: readonly [number, number][] = [
  [1, -1], // 0 NORTH_EAST
  [1, 0],  // 1 EAST
  [0, 1],  // 2 SOUTH_EAST
  [-1, 1], // 3 SOUTH_WEST
  [-1, 0], // 4 WEST
  [0, -1], // 5 NORTH_WEST
];

const CHAR_TO_ANGLE: Record<string, number> = {
  w: 0,
  e: 1,
  d: 2,
  a: 4,
  q: 5,
};

const ANGLE_TO_CHAR: Record<number, string> = {
  0: 'w',
  1: 'e',
  2: 'd',
  4: 'a',
  5: 'q',
};

const DIR_TOKENS = new Set([
  'NORTH_EAST',
  'EAST',
  'SOUTH_EAST',
  'SOUTH_WEST',
  'WEST',
  'NORTH_WEST',
  'NE',
  'E',
  'SE',
  'SW',
  'W',
  'NW',
]);

export const MIN_SECRET_PATTERNS = 8;
export const MAX_SECRET_PATTERNS = 32;
export const MIN_DISTINCT_PATTERNS = 6;
export const PBKDF2_ITERATIONS = 100_000;

function undirectedEdge(a: [number, number], b: [number, number]): string {
  const ak = `${a[0]},${a[1]}`;
  const bk = `${b[0]},${b[1]}`;
  return ak < bk ? `${ak}|${bk}` : `${bk}|${ak}`;
}

function rotateAxial(q: number, r: number, times: number): [number, number] {
  let x = q;
  let z = r;
  let y = -x - z;
  const t = ((times % 6) + 6) % 6;
  for (let i = 0; i < t; i++) {
    const nx = -z;
    const nz = -y;
    const ny = -x;
    x = nx;
    z = nz;
    y = ny;
  }
  return [x, z];
}

function normalizePoints(pts: [number, number][]): [number, number][] {
  let minQ = Infinity;
  let minR = Infinity;
  for (const [q, r] of pts) {
    if (q < minQ) minQ = q;
    if (r < minR) minR = r;
  }
  return pts.map(([q, r]) => [q - minQ, r - minR]);
}

/** 校验单个角序列是否合法：仅含 q/w/e/a/d，非空，且在六边形网格上无重叠边 */
export function isValidHexAngleSequence(sig: string): boolean {
  const s = sig.trim().toLowerCase();
  if (!s || s.length > 64 || !/^[qwead]+$/.test(s)) {
    return false;
  }
  let dir = 0;
  let q = 0;
  let r = 0;
  const edges = new Set<string>();

  const step = (): boolean => {
    const [dq, dr] = HEX_DIRS[dir];
    const nq = q + dq;
    const nr = r + dr;
    const edge = undirectedEdge([q, r], [nq, nr]);
    if (edges.has(edge)) return false;
    edges.add(edge);
    q = nq;
    r = nr;
    return true;
  };

  for (const ch of s) {
    const ang = CHAR_TO_ANGLE[ch];
    if (ang === undefined) return false;
    if (!step()) return false;
    dir = (dir + ang) % 6;
  }
  return step();
}

/** 手画输入规范化：按六边形轴向坐标 (q, r) 还原无向边集，6 旋转平移归零取字典序最小串，同时提取相对角序列 */
export function canonicalizeDrawnCoords(
  coords: Array<[number, number]>,
): { ok: true; sig: string; canonicalEdgeKey: string } | { ok: false; error: string } {
  if (!coords || coords.length < 3) {
    return { ok: false, error: '手绘图案至少需要 2 条相连的边（3 个格点）' };
  }
  const edges = new Set<string>();
  const dirs: number[] = [];

  for (let i = 0; i < coords.length - 1; i++) {
    const [q1, r1] = coords[i];
    const [q2, r2] = coords[i + 1];
    const dq = q2 - q1;
    const dr = r2 - r1;
    const dirIdx = HEX_DIRS.findIndex(([hq, hr]) => hq === dq && hr === dr);
    if (dirIdx < 0) {
      return { ok: false, error: '相邻格点不满足六边形邻接关系' };
    }
    const edge = undirectedEdge([q1, r1], [q2, r2]);
    if (edges.has(edge)) {
      return { ok: false, error: '图案包含重复/重叠的边，不符合咒法学图案规范' };
    }
    edges.add(edge);
    dirs.push(dirIdx);
  }

  let sig = '';
  for (let i = 1; i < dirs.length; i++) {
    const diff = (dirs[i] - dirs[i - 1] + 6) % 6;
    const ch = ANGLE_TO_CHAR[diff];
    if (!ch) {
      return { ok: false, error: '图案包含非法 180° 折返边' };
    }
    sig += ch;
  }

  let bestKey: string | null = null;
  for (let rot = 0; rot < 6; rot++) {
    const rotated = normalizePoints(coords.map(([q, r]) => rotateAxial(q, r, rot)));
    const edgeList: string[] = [];
    for (let i = 0; i < rotated.length - 1; i++) {
      edgeList.push(undirectedEdge(rotated[i], rotated[i + 1]));
    }
    edgeList.sort();
    const key = edgeList.join(';');
    if (bestKey === null || key < bestKey) {
      bestKey = key;
    }
  }

  return {
    ok: true,
    sig,
    canonicalEdgeKey: bestKey || '',
  };
}

/**
 * 解析多种粘贴格式并规范化：
 * - `qaq|waq|wqaqw|...`
 * - `<EAST, qaq> <NORTH_EAST, wqaqw>` 或 `{EAST, qaq}`
 * - `HexPattern(EAST qaq)` 或 `iota:pattern{EAST,qaq}`
 * - 空格 / 换行 / 逗号分隔的角序列
 */
export function parsePatternSecretInput(
  raw: string,
): { ok: true; patterns: string[]; canonical: string } | { ok: false; error: string } {
  const text = String(raw ?? '').trim();
  if (!text) {
    return { ok: false, error: '请输入或生成图案私钥序列' };
  }

  // 1. 先提取结构化包装形式（如 <EAST, qaq>, {NORTH_EAST, waaw}, HexPattern(EAST qaq), iota:pattern{EAST,qaq}）
  const structuredRe =
    /(?:iota:pattern\s*)?(?:HexPattern\s*)?[<{(\[]\s*([A-Za-z_]+)\s*[,:\s]\s*([qweadsQWEADS]+)\s*[>})\]]/g;
  const extracted: string[] = [];
  let hasStructured = false;
  let m: RegExpExecArray | null;
  while ((m = structuredRe.exec(text)) !== null) {
    const maybeDir = m[1].toUpperCase();
    if (DIR_TOKENS.has(maybeDir)) {
      hasStructured = true;
      extracted.push(m[2].toLowerCase());
    }
  }

  let patterns: string[];
  if (hasStructured) {
    patterns = extracted;
  } else {
    // 2. 按 | / 换行 / 逗号 / 分号 / 空白拆词，自动剥离独立方向词（如 EAST）
    const tokens = text
      .replace(/[<>(){}\[\]]/g, ' ')
      .split(/[\s|,;，；]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    patterns = [];
    for (const tok of tokens) {
      if (DIR_TOKENS.has(tok.toUpperCase())) {
        // 如果后面紧跟合法角序列，则视作起始方向并剥离；注意单字母 e/w/a/d/q 作为独立 token 时只在全大写 E/W 且非纯小写序列时当方向处理
        if (tok === tok.toUpperCase() && tok.length >= 2) {
          continue;
        }
        if (tok === 'E' || tok === 'W') {
          continue;
        }
      }
      patterns.push(tok.toLowerCase());
    }
  }

  if (patterns.length < MIN_SECRET_PATTERNS || patterns.length > MAX_SECRET_PATTERNS) {
    return {
      ok: false,
      error: `图案数量须在 ${MIN_SECRET_PATTERNS}–${MAX_SECRET_PATTERNS} 个之间（当前 ${patterns.length} 个）`,
    };
  }

  for (let i = 0; i < patterns.length; i++) {
    const p = patterns[i];
    if (!/^[qwead]+$/.test(p)) {
      return {
        ok: false,
        error: `第 ${i + 1} 个图案 "${p}" 含非法字符（仅允许小写 q/w/e/a/d，不支持 s 回退）`,
      };
    }
    if (!isValidHexAngleSequence(p)) {
      return {
        ok: false,
        error: `第 ${i + 1} 个图案 "${p}" 存在重叠边或超长，不是合法的六边形图案`,
      };
    }
  }

  const uniqueCount = new Set(patterns).size;
  if (uniqueCount < MIN_DISTINCT_PATTERNS) {
    return {
      ok: false,
      error: `去重后至少需要 ${MIN_DISTINCT_PATTERNS} 个不同图案（当前仅 ${uniqueCount} 个）`,
    };
  }

  return {
    ok: true,
    patterns,
    canonical: patterns.join('|'),
  };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const buf = await globalThis.crypto.subtle.digest(
    'SHA-256',
    data as BufferSource,
  );
  return new Uint8Array(buf);
}

/**
 * 单向派生：
 * - masterKey = PBKDF2-SHA256(canonicalSecret, "hexathon:" + contestSalt, 100000, 32 bytes)
 * - authHash = hex(SHA256("auth:" || masterKey))
 * - sigilBytes = SHA256("sigil:" || masterKey)（32 字节 → 8×4 公开图案阵）
 */
export async function deriveCredentials(
  canonicalSecret: string,
  contestSalt: string,
): Promise<{ authHash: string; publicSigil32: string; sigilBytes: Uint8Array }> {
  const enc = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(canonicalSecret),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );

  const masterBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(`hexathon:${contestSalt}`),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  const masterKey = new Uint8Array(masterBits);

  const authBytes = await sha256Bytes(concatBytes(enc.encode('auth:'), masterKey));
  const sigilBytes = await sha256Bytes(concatBytes(enc.encode('sigil:'), masterKey));

  return {
    authHash: bytesToHex(authBytes),
    publicSigil32: bytesToHex(sigilBytes),
    sigilBytes,
  };
}

export async function hashOpenId(openId: string, contestSalt: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await sha256Bytes(enc.encode(`openid:${contestSalt}:${openId.trim()}`));
  return bytesToHex(digest);
}
