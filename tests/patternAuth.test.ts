import { describe, expect, it } from 'vitest';
import {
  canonicalizeDrawnCoords,
  deriveCredentials,
  hashOpenId,
  isValidHexAngleSequence,
  parsePatternSecretInput,
} from '../src/shared/patternAuth';
import {
  generateRandomPatternSecret,
  sigilHexToItems,
  VOCAB_ITEMS,
  VOCAB_VERSION,
} from '../src/shared/vocab';
import {
  extractSecretFromPngBytes,
  injectCredentialChunks,
} from '../src/lib/credentialCard';

// 1x1 透明合法 PNG 样本（用于 tEXt 元数据块注入与解析测试）
const MINIMAL_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('vanilla vocab & patternAuth', () => {
  it('locks only pure vanilla hexcasting patterns with unique valid shapes', () => {
    expect(VOCAB_VERSION).toBe('v2-vanilla');
    expect(VOCAB_ITEMS.length).toBeGreaterThanOrEqual(64);
    const sigs = new Set(VOCAB_ITEMS.map((v) => v.sig));
    expect(sigs.size).toBe(VOCAB_ITEMS.length);
    for (const item of VOCAB_ITEMS) {
      expect(item.modid).toBe('hexcasting');
      expect(isValidHexAngleSequence(item.sig)).toBe(true);
    }
  });

  it('rejects overlapping edges and 180-degree backtrack s', () => {
    expect(isValidHexAngleSequence('qaq')).toBe(true);
    expect(isValidHexAngleSequence('waaw')).toBe(true);
    expect(isValidHexAngleSequence('qsq')).toBe(false); // 含 s
    expect(isValidHexAngleSequence('eeeeee')).toBe(false); // 闭环后第 7 条边重叠第 1 条边
    expect(isValidHexAngleSequence('eeeee')).toBe(true); // 正六边形 6 条边无重叠
  });

  it('enforces >= 8 patterns (allowing 33+) and >= 6 distinct patterns', () => {
    const tooShort = parsePatternSecretInput('qaq|waaw|wqaqw|qaa|eaa|daa|aww');
    expect(tooShort.ok).toBe(false);

    const lowEntropy = parsePatternSecretInput('qaq|qaq|qaq|qaq|waaw|wqaqw|qaa|eaa');
    expect(lowEntropy.ok).toBe(false);

    const good = parsePatternSecretInput(
      '<EAST, qaq> <NORTH_EAST, waaw> {WEST, wqaqw} HexPattern(SOUTH_EAST qaa) <EAST, eaa> <EAST, daa> <EAST, aww> <EAST, dww>',
    );
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.canonical).toBe('qaq|waaw|wqaqw|qaa|eaa|daa|aww|dww');
    }

    // 允许超过 32 个自定义手绘图案
    const long36 = Array.from({ length: 36 }, (_, i) => VOCAB_ITEMS[i].sig).join('|');
    const longRes = parsePatternSecretInput(long36);
    expect(longRes.ok).toBe(true);
    if (longRes.ok) {
      expect(longRes.patterns.length).toBe(36);
    }
  });

  it('generates valid random secrets of 8-12 patterns', () => {
    const picked = generateRandomPatternSecret(10);
    expect(picked.length).toBe(10);
    const res = parsePatternSecretInput(picked.map((p) => p.sig).join('|'));
    expect(res.ok).toBe(true);
  });

  it('canonicalizes hand-drawn axial coordinates invariant under rotation', () => {
    // drawn1: (0,0)->(1,0)[E]->(2,-1)[NE]->(2,-2)[NW] => 逆时针连转两次 (qq)
    const drawn1 = canonicalizeDrawnCoords([
      [0, 0],
      [1, 0],
      [2, -1],
      [2, -2],
    ]);
    // drawn2: 顺时针整体旋转 60° 并平移：(3,3)->(3,4)[SE]->(4,4)[E]->(5,3)[NE] => 同样为 qq
    const drawn2 = canonicalizeDrawnCoords([
      [3, 3],
      [3, 4],
      [4, 4],
      [5, 3],
    ]);
    expect(drawn1.ok).toBe(true);
    expect(drawn2.ok).toBe(true);
    if (drawn1.ok && drawn2.ok) {
      expect(drawn1.sig).toBe(drawn2.sig);
      expect(drawn1.canonicalEdgeKey).toBe(drawn2.canonicalEdgeKey);
    }
  });

  it('derives deterministic authHash and 32-byte publicSigil32 via PBKDF2-SHA256', async () => {
    const canonical = 'qaq|waaw|wqaqw|qaa|eaa|daa|aww|dww';
    const a = await deriveCredentials(canonical, 'test-salt');
    const b = await deriveCredentials(canonical, 'test-salt');
    const c = await deriveCredentials(canonical, 'other-salt');
    expect(a.authHash).toBe(b.authHash);
    expect(a.publicSigil32).toBe(b.publicSigil32);
    expect(a.authHash).not.toBe(a.publicSigil32);
    expect(a.authHash).not.toBe(c.authHash);
    expect(a.publicSigil32).toMatch(/^[0-9a-f]{64}$/);
    expect(sigilHexToItems(a.publicSigil32).length).toBe(32);

    const h1 = await hashOpenId('OPENID_123', 'test-salt');
    const h2 = await hashOpenId('OPENID_123', 'test-salt');
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('round-trips credential metadata via PNG tEXt chunks', () => {
    const canonical = 'qaq|waaw|wqaqw|qaa|eaa|daa|aww|dww';
    const sigil = 'a'.repeat(64);
    const out = injectCredentialChunks(MINIMAL_PNG, {
      secret: canonical,
      sigil,
      edition: 'Hexathon #1',
    });
    const parsed = extractSecretFromPngBytes(out);
    expect(parsed).not.toBeNull();
    expect(parsed?.secret).toBe(canonical);
    expect(parsed?.sigil).toBe(sigil);
    expect(parsed?.edition).toBe('Hexathon #1');
    expect(parsed?.version).toBe('v2-vanilla');
  });
});
