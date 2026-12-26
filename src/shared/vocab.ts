import vocabData from './vocab256.json';

export interface VocabItem {
  index: number;
  id: string;
  modid: string;
  startDir: number;
  sig: string;
  nameZh: string;
  nameEn: string;
}

export const VOCAB_VERSION: string = vocabData.version;
export const VOCAB_ITEMS: readonly VocabItem[] = vocabData.items as VocabItem[];

const SIG_MAP = new Map<string, VocabItem>();
for (const item of VOCAB_ITEMS) {
  SIG_MAP.set(item.sig, item);
}

export function getVocabItem(index: number): VocabItem {
  const len = VOCAB_ITEMS.length;
  const idx = ((index % len) + len) % len;
  return VOCAB_ITEMS[idx];
}

export function findVocabBySig(sig: string): VocabItem | undefined {
  return SIG_MAP.get(sig.toLowerCase().trim());
}

/** 将 64 位十六进制串（32 字节）映射为 32 枚原版 Hex Casting 图案（用于三层圆形法阵公开印记） */
export function sigilHexToItems(sigilHex: string): VocabItem[] {
  const clean = sigilHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    return [];
  }
  const len = VOCAB_ITEMS.length;
  const result: VocabItem[] = [];
  for (let i = 0; i < 32; i++) {
    const byteVal = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    result.push(VOCAB_ITEMS[byteVal % len]);
  }
  return result;
}

function randomIndex(maxExclusive: number, rng: Crypto): number {
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  while (true) {
    rng.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % maxExclusive;
  }
}

/** 从原版 Hex Casting 词表随机抽取指定数量图案（默认 8 枚，保证去重 ≥ 6 种） */
export function generateRandomPatternSecret(count = 8): VocabItem[] {
  const safeCount = Math.max(8, Math.min(64, Math.floor(count)));
  const rng =
    typeof globalThis !== 'undefined' &&
    typeof globalThis.crypto?.getRandomValues === 'function'
      ? globalThis.crypto
      : null;
  if (!rng) {
    throw new Error('当前环境缺少安全随机数生成器');
  }

  for (let attempt = 0; attempt < 16; attempt++) {
    const picked: VocabItem[] = [];
    for (let i = 0; i < safeCount; i++) {
      picked.push(VOCAB_ITEMS[randomIndex(VOCAB_ITEMS.length, rng)]);
    }
    if (new Set(picked.map((p) => p.sig)).size >= 6) {
      return picked;
    }
  }

  const pool = [...VOCAB_ITEMS];
  const out: VocabItem[] = [];
  for (let i = 0; i < safeCount && pool.length > 0; i++) {
    const pickIdx = randomIndex(pool.length, rng);
    out.push(pool.splice(pickIdx, 1)[0]);
  }
  return out;
}
