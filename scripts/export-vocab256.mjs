#!/usr/bin/env node
/**
 * 从 public/pattern-data/patterns.json 确定性导出 256 个基础图案词表（v1）。
 * 规则（开赛锁定顺序与版本号）：
 * - 优先级：hexcasting（原版优先）→ hexal → moreiotas → hexical → complexhex
 * - 过滤掉 per-world（卓越法术）、含 's' 回退、含重叠边、长度不在 2..12 的图案
 * - 按 `ns:id` 字典序稳定排序，且 canonicalKey 与小写角序列均严格去重
 * - 恰好 256 项，用于随机助记词与 32 字节公开印记（8×4 图案阵）的 1:1 映射
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcPath = path.join(rootDir, 'public', 'pattern-data', 'patterns.json');
const outJsonPath = path.join(rootDir, 'src', 'shared', 'vocab256.json');

const HEX_DIRS = [
  [1, -1], // 0 NORTH_EAST
  [1, 0],  // 1 EAST
  [0, 1],  // 2 SOUTH_EAST
  [-1, 1], // 3 SOUTH_WEST
  [-1, 0], // 4 WEST
  [0, -1], // 5 NORTH_WEST
];
const ANGLE_TO_CHAR = ['w', 'e', 'd', 's', 'a', 'q'];

function validNoOverlap(startDir, angles) {
  let dir = ((startDir % 6) + 6) % 6;
  let q = 0;
  let r = 0;
  const edges = new Set();
  const step = () => {
    const [dq, dr] = HEX_DIRS[dir];
    const nq = q + dq;
    const nr = r + dr;
    const a = `${q},${r}`;
    const b = `${nq},${nr}`;
    const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (edges.has(edge)) return false;
    edges.add(edge);
    q = nq;
    r = nr;
    return true;
  };
  for (const ang of angles) {
    if (ang === 3) return false;
    if (!step()) return false;
    dir = (dir + ang) % 6;
  }
  return step();
}

const raw = JSON.parse(fs.readFileSync(srcPath, 'utf8'));
const priority = ['hexcasting', 'hexal', 'moreiotas', 'hexical', 'complexhex'];
const seenCanonical = new Set();
const seenSig = new Set();
const items = [];

for (const mod of priority) {
  const candidates = raw
    .filter(
      (p) =>
        p.modid === mod &&
        !p.is_per_world &&
        Array.isArray(p.angles) &&
        p.angles.length >= 2 &&
        p.angles.length <= 12 &&
        validNoOverlap(p.startDir, p.angles),
    )
    .sort((a, b) => `${a.ns}:${a.id}`.localeCompare(`${b.ns}:${b.id}`));

  for (const p of candidates) {
    const sig = p.angles.map((a) => ANGLE_TO_CHAR[a]).join('');
    if (!/^[qwead]+$/.test(sig)) continue;
    if (!p.canonicalKey || seenCanonical.has(p.canonicalKey) || seenSig.has(sig)) continue;
    seenCanonical.add(p.canonicalKey);
    seenSig.add(sig);
    items.push({
      index: items.length,
      id: `${p.ns}:${p.id}`,
      modid: p.modid,
      startDir: p.startDir,
      sig,
      nameZh: p.names?.zh_cn || p.names?.en_us || p.id,
      nameEn: p.names?.en_us || p.id,
    });
    if (items.length === 256) break;
  }
  if (items.length === 256) break;
}

if (items.length !== 256) {
  console.error(`Expected 256 patterns, got ${items.length}`);
  process.exit(1);
}

const output = {
  version: 'v1',
  count: 256,
  items,
};

fs.writeFileSync(outJsonPath, JSON.stringify(output, null, 2) + '\n', 'utf8');
console.log(`Exported ${items.length} patterns (v1) to ${path.relative(rootDir, outJsonPath)}`);
