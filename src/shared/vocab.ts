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

export function getVocabItem(byteIndex: number): VocabItem {
  const idx = ((byteIndex % 256) + 256) % 256;
  return VOCAB_ITEMS[idx];
}

export function findVocabBySig(sig: string): VocabItem | undefined {
  return SIG_MAP.get(sig.toLowerCase().trim());
}

/** 将 64 位十六进制串（32 字节）映射为 32 个公开印记图案（用于 8×4 图案阵） */
export function sigilHexToItems(sigilHex: string): VocabItem[] {
  const clean = sigilHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    return [];
  }
  const result: VocabItem[] = [];
  for (let i = 0; i < 32; i++) {
    const byteVal = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    result.push(VOCAB_ITEMS[byteVal]);
  }
  return result;
}

/** 使用安全随机源从 256 基础词表随机抽取 8–12 个有序图案（保证去重数 ≥ 6） */
export function generateRandomPatternSecret(count = 10): VocabItem[] {
  const safeCount = Math.max(8, Math.min(12, Math.floor(count)));
  const rng =
    typeof globalThis !== 'undefined' &&
    typeof globalThis.crypto?.getRandomValues === 'function'
      ? globalThis.crypto
      : null;
  if (!rng) {
    throw new Error('当前环境缺少安全随机数生成器 crypto.getRandomValues');
  }

  for (let attempt = 0; attempt < 16; attempt++) {
    const bytes = new Uint8Array(safeCount);
    rng.getRandomValues(bytes);
    const picked = Array.from(bytes, (b) => VOCAB_ITEMS[b]);
    const uniqueSigs = new Set(picked.map((p) => p.sig));
    if (uniqueSigs.size >= 6) {
      return picked;
    }
  }
  // 极端兜底：无放回抽取
  const pool = [...VOCAB_ITEMS];
  const out: VocabItem[] = [];
  const buf = new Uint32Array(1);
  for (let i = 0; i < safeCount; i++) {
    rng.getRandomValues(buf);
    const pickIdx = buf[0] % pool.length;
    out.push(pool.splice(pickIdx, 1)[0]);
  }
  return out;
}
