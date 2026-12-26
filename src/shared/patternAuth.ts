/**
 * 图案密钥解析、合法性校验、规范化与单向派生（浏览器 & Cloudflare Workers 共用）
 *
 * 规则：
 * - 数量：8 个及以上（防滥用安全上限 256）
 * - 去重后至少 6 种不同图案
 * - 每个图案均为合法六边形无重叠边角序列，且仅含 q / w / e / a / d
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
export const SAFETY_MAX_PATTERNS = 256;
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
    return { ok: false, error: '请至少画出 2 段相连的折线' };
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
      return { ok: false, error: '格点不相邻' };
    }
    const edge = undirectedEdge([q1, r1], [q2, r2]);
    if (edges.has(edge)) {
      return { ok: false, error: '不能重复经过同一条边' };
    }
    edges.add(edge);
    dirs.push(dirIdx);
  }

  let sig = '';
  for (let i = 1; i < dirs.length; i++) {
    const diff = (dirs[i] - dirs[i - 1] + 6) % 6;
    const ch = ANGLE_TO_CHAR[diff];
    if (!ch) {
      return { ok: false, error: '不能 180° 原路折返' };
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

/** 提取原始输入中的图案笔顺列表（不抛错，供 UI 实时展示已绘制/已输入图案） */
export function extractRawPatterns(raw: string): string[] {
  const text = String(raw ?? '').trim();
  if (!text) return [];

  const structuredRe =
    /(?:iota:pattern\s*)?(?:HexPattern\s*)?[<{(\[]\s*([A-Za-z_]+)\s*[,:\s]\s*([qweadsQWEADS]+)\s*[>})\]]/g;
  const extracted: string[] = [];
  let hasStructured = false;
  let m: RegExpExecArray | null;
  while ((m = structuredRe.exec(text)) !== null) {
    if (DIR_TOKENS.has(m[1].toUpperCase())) {
      hasStructured = true;
      extracted.push(m[2].toLowerCase());
    }
  }

  if (hasStructured) return extracted;

  const tokens = text
    .replace(/[<>(){}\[\]]/g, ' ')
    .split(/[\s|,;，；]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const patterns: string[] = [];
  for (const tok of tokens) {
    if (DIR_TOKENS.has(tok.toUpperCase())) {
      if ((tok === tok.toUpperCase() && tok.length >= 2) || tok === 'E' || tok === 'W') {
        continue;
      }
    }
    patterns.push(tok.toLowerCase());
  }
  return patterns;
}

export interface PatternSecretInspection {
  patterns: string[];
  validPatterns: string[];
  invalidIndices: number[];
  count: number;
  uniqueCount: number;
  ok: boolean;
  canonical: string;
  error?: string;
}

export function inspectPatternSecret(raw: string): PatternSecretInspection {
  const patterns = extractRawPatterns(raw);
  const invalidIndices: number[] = [];
  const validPatterns: string[] = [];

  for (let i = 0; i < patterns.length; i++) {
    if (isValidHexAngleSequence(patterns[i])) {
      validPatterns.push(patterns[i]);
    } else {
      invalidIndices.push(i);
    }
  }

  const uniqueCount = new Set(validPatterns).size;

  if (patterns.length === 0) {
    return {
      patterns,
      validPatterns,
      invalidIndices,
      count: 0,
      uniqueCount: 0,
      ok: false,
      canonical: '',
      error: '请绘制或导入图案密钥',
    };
  }

  if (invalidIndices.length > 0) {
    const first = invalidIndices[0];
    return {
      patterns,
      validPatterns,
      invalidIndices,
      count: patterns.length,
      uniqueCount,
      ok: false,
      canonical: '',
      error: `第 ${first + 1} 个图案「${patterns[first]}」不合法（仅允许无重叠的 q/w/e/a/d）`,
    };
  }

  if (patterns.length < MIN_SECRET_PATTERNS) {
    return {
      patterns,
      validPatterns,
      invalidIndices,
      count: patterns.length,
      uniqueCount,
      ok: false,
      canonical: '',
      error: `至少需要 ${MIN_SECRET_PATTERNS} 个图案（当前 ${patterns.length} 个）`,
    };
  }

  if (patterns.length > SAFETY_MAX_PATTERNS) {
    return {
      patterns,
      validPatterns,
      invalidIndices,
      count: patterns.length,
      uniqueCount,
      ok: false,
      canonical: '',
      error: `图案数量过多（上限 ${SAFETY_MAX_PATTERNS} 个）`,
    };
  }

  if (uniqueCount < MIN_DISTINCT_PATTERNS) {
    return {
      patterns,
      validPatterns,
      invalidIndices,
      count: patterns.length,
      uniqueCount,
      ok: false,
      canonical: '',
      error: `至少需要 ${MIN_DISTINCT_PATTERNS} 种不同图案（当前 ${uniqueCount} 种）`,
    };
  }

  return {
    patterns,
    validPatterns,
    invalidIndices,
    count: patterns.length,
    uniqueCount,
    ok: true,
    canonical: patterns.join('|'),
  };
}

export function parsePatternSecretInput(
  raw: string,
): { ok: true; patterns: string[]; canonical: string } | { ok: false; error: string } {
  const res = inspectPatternSecret(raw);
  if (!res.ok) {
    return { ok: false, error: res.error || '图案密钥无效' };
  }
  return {
    ok: true,
    patterns: res.patterns,
    canonical: res.canonical,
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
 * - sigilBytes = SHA256("sigil:" || masterKey)（32 字节 → 8×4 公开印记）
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
