import extractChunks from 'png-chunks-extract';
import encodeChunks from 'png-chunks-encode';
import textChunk from 'png-chunk-text';
import {
  anglesFromSignature,
  buildReadableSegments,
  coordToPx,
  findDupIndices,
  patternPoints,
} from '@hexcasting-cn/hex-renderer';
import { findVocabBySig, sigilHexToItems, VOCAB_VERSION } from '../shared/vocab';

const CHUNK_KEY_SECRET = 'hexathon_secret';
const CHUNK_KEY_SIGIL = 'hexathon_sigil';
const CHUNK_KEY_VERSION = 'hexathon_ver';
const CHUNK_KEY_EDITION = 'hexathon_edition';

export interface CredentialCardOptions {
  edition: string;
  theme: string;
  nickname: string;
  roleLabel: string;
  canonicalSecret: string;
  patterns: string[];
  publicSigil32: string;
}

function lerpRgb(
  t: number,
  a: [number, number, number],
  b: [number, number, number],
): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

/** 在 Canvas 上指定矩形区域居中绘制单个六边形图案 */
function drawPatternInBox(
  ctx: CanvasRenderingContext2D,
  sig: string,
  startDir: number,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: {
    tail: [number, number, number];
    head: [number, number, number];
    strokeScale?: number;
    showStart?: boolean;
  },
) {
  const angles = anglesFromSignature(sig);
  if (!angles) return;
  const pts = patternPoints(startDir, angles);
  const dup = findDupIndices(pts);
  const px = pts.map(([q, r]) => coordToPx(q, r, 10));

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [vx, vy] of px) {
    if (vx < minX) minX = vx;
    if (vx > maxX) maxX = vx;
    if (vy < minY) minY = vy;
    if (vy > maxY) maxY = vy;
  }

  const spanX = Math.max(12, maxX - minX);
  const spanY = Math.max(12, maxY - minY);
  const pad = Math.min(w, h) * 0.18;
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const tx = (vx: number) => x + w / 2 + (vx - cx) * scale;
  const ty = (vy: number) => y + h / 2 + (vy - cy) * scale;

  const segs = buildReadableSegments(px, dup, 0.14);
  const denom = Math.max(1, segs.length - 1);
  const lw = Math.max(1.4, (opts.strokeScale ?? 1) * Math.min(3.2, scale * 0.2));

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const s of segs) {
    const t = segs.length <= 1 ? 0.5 : s.index / denom;
    const color = lerpRgb(t, opts.tail, opts.head);
    // 柔光外晕
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = lw * 2.2;
    ctx.beginPath();
    ctx.moveTo(tx(s.x1), ty(s.y1));
    ctx.lineTo(tx(s.x2), ty(s.y2));
    ctx.stroke();

    // 主线
    ctx.globalAlpha = 0.98;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(tx(s.x1), ty(s.y1));
    ctx.lineTo(tx(s.x2), ty(s.y2));
    ctx.stroke();
  }

  if (opts.showStart && px.length > 0) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(tx(px[0][0]), ty(px[0][1]), lw * 1.15, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 将 PNG 二进制写入 tEXt 元数据块（置于 IEND 之前），支持后续拖图自动登录 */
export function injectCredentialChunks(
  pngBytes: Uint8Array,
  meta: {
    secret: string;
    sigil: string;
    edition: string;
    vocabVersion?: string;
  },
): Uint8Array {
  const chunks = extractChunks(pngBytes).filter((ch) => {
    if (ch.name !== 'tEXt') return true;
    try {
      const dec = textChunk.decode(ch.data);
      return ![CHUNK_KEY_SECRET, CHUNK_KEY_SIGIL, CHUNK_KEY_VERSION, CHUNK_KEY_EDITION].includes(
        dec.keyword,
      );
    } catch {
      return true;
    }
  });

  const injected = [
    textChunk.encode(CHUNK_KEY_SECRET, meta.secret),
    textChunk.encode(CHUNK_KEY_SIGIL, meta.sigil),
    textChunk.encode(CHUNK_KEY_VERSION, meta.vocabVersion || VOCAB_VERSION),
    textChunk.encode(CHUNK_KEY_EDITION, meta.edition),
  ];

  // 插入到最后一个 chunk (IEND) 之前
  const insertAt = Math.max(1, chunks.length - 1);
  chunks.splice(insertAt, 0, ...injected);
  return new Uint8Array(encodeChunks(chunks));
}

/** 从凭证卡 PNG 二进制中提取私钥角序列（tEXt 块） */
export function extractSecretFromPngBytes(pngBytes: Uint8Array): {
  secret: string;
  sigil: string;
  version: string;
  edition: string;
} | null {
  try {
    const chunks = extractChunks(pngBytes);
    let secret = '';
    let sigil = '';
    let version = '';
    let edition = '';
    for (const ch of chunks) {
      if (ch.name !== 'tEXt') continue;
      const dec = textChunk.decode(ch.data);
      if (dec.keyword === CHUNK_KEY_SECRET) secret = dec.text;
      else if (dec.keyword === CHUNK_KEY_SIGIL) sigil = dec.text;
      else if (dec.keyword === CHUNK_KEY_VERSION) version = dec.text;
      else if (dec.keyword === CHUNK_KEY_EDITION) edition = dec.text;
    }
    if (!secret) return null;
    return { secret, sigil, version, edition };
  } catch {
    return null;
  }
}

export async function extractSecretFromPngFile(file: Blob): Promise<{
  secret: string;
  sigil: string;
  version: string;
  edition: string;
} | null> {
  const buf = await file.arrayBuffer();
  return extractSecretFromPngBytes(new Uint8Array(buf));
}

/** 生成本地黑底暗纹防丢凭证卡 PNG（含私钥图案、角序列文本、8×4 公开印记缩略图及 tEXt 元数据） */
export async function generateCredentialCardPng(
  opts: CredentialCardOptions,
): Promise<Blob> {
  const W = 1280;
  const H = 740;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('浏览器不支持 Canvas 2D 绘制');
  }

  // 1. 深邃石板底色 + 暗纹微光
  ctx.fillStyle = '#0d101d';
  ctx.fillRect(0, 0, W, H);

  const grad = ctx.createRadialGradient(220, 120, 40, 640, 370, 820);
  grad.addColorStop(0, 'rgba(126, 58, 242, 0.22)');
  grad.addColorStop(0.55, 'rgba(145, 75, 151, 0.08)');
  grad.addColorStop(1, 'rgba(11, 14, 24, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 六边形点阵暗纹
  ctx.fillStyle = 'rgba(164, 184, 224, 0.14)';
  const stepX = 36;
  const stepY = 31;
  for (let row = 0; row < H / stepY + 2; row++) {
    for (let col = 0; col < W / stepX + 2; col++) {
      const gx = col * stepX + (row % 2 ? stepX / 2 : 0);
      const gy = row * stepY;
      ctx.beginPath();
      ctx.arc(gx, gy, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 外边框
  roundRectPath(ctx, 22, 22, W - 44, H - 44, 20);
  ctx.strokeStyle = 'rgba(183, 132, 247, 0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. 顶部信息栏
  ctx.fillStyle = '#b784f7';
  ctx.font = '600 18px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`${opts.edition.toUpperCase()}  ·  THEME: ${opts.theme.toUpperCase()}`, 54, 72);

  ctx.fillStyle = '#eef0f8';
  ctx.font = '700 32px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('Hexathon 参赛私钥凭证卡', 54, 114);

  // 昵称与身份徽章
  ctx.fillStyle = '#a6aec8';
  ctx.font = '500 18px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`绑定成员：${opts.nickname}（${opts.roleLabel}）`, 54, 148);

  // 右上角警示角标
  roundRectPath(ctx, W - 365, 50, 310, 44, 10);
  ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(244, 63, 94, 0.45)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#fda4af';
  ctx.font = '600 15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('请私密妥善保存 · 切勿发到群聊', W - 344, 78);

  // 3. 左侧：私钥图案可视化区
  const leftX = 54;
  const leftY = 178;
  const leftW = 735;
  const leftH = 382;
  roundRectPath(ctx, leftX, leftY, leftW, leftH, 16);
  ctx.fillStyle = 'rgba(18, 22, 38, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(164, 184, 224, 0.18)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#c9a2fa';
  ctx.font = '600 15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  const visiblePatterns = opts.patterns.slice(0, 36);
  const titleSuffix =
    opts.patterns.length > visiblePatterns.length
      ? `（共 ${opts.patterns.length} 枚，图示前 ${visiblePatterns.length} 枚，完整序列见底部与图片内嵌数据）`
      : `（共 ${opts.patterns.length} 枚）`;
  ctx.fillText(`图案密钥${titleSuffix}`, leftX + 20, leftY + 32);

  const count = visiblePatterns.length;
  const cols = count <= 8 ? 4 : count <= 12 ? 4 : count <= 20 ? 5 : 6;
  const rows = Math.max(1, Math.ceil(count / cols));
  const gridPadX = 20;
  const gridTop = leftY + 48;
  const gridW = leftW - gridPadX * 2;
  const gridH = leftH - 64;
  const cellW = gridW / cols;
  const cellH = gridH / rows;

  for (let i = 0; i < count; i++) {
    const sig = visiblePatterns[i];
    const vocab = findVocabBySig(sig);
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = leftX + gridPadX + col * cellW;
    const cy = gridTop + row * cellH;

    roundRectPath(ctx, cx + 4, cy + 4, cellW - 8, cellH - 8, 10);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.fill();

    // 序号
    ctx.fillStyle = 'rgba(166, 174, 200, 0.65)';
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(String(i + 1).padStart(2, '0'), cx + 11, cy + 20);

    drawPatternInBox(ctx, sig, vocab?.startDir ?? 1, cx + 8, cy + 16, cellW - 16, cellH - 24, {
      tail: [96, 217, 250],
      head: [235, 128, 245],
      strokeScale: 1.05,
      showStart: true,
    });
  }

  // 4. 右侧：三层圆形法阵公开印记（6 + 10 + 16 = 32 枚原版 Hex Casting 图案）
  const rightX = 812;
  const rightY = 178;
  const rightW = 414;
  const rightH = 382;
  roundRectPath(ctx, rightX, rightY, rightW, rightH, 16);
  ctx.fillStyle = 'rgba(18, 22, 38, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(164, 184, 224, 0.18)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#7dd3fc';
  ctx.font = '600 15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('公开印记法阵', rightX + 20, rightY + 32);

  const sigilItems = sigilHexToItems(opts.publicSigil32);
  if (sigilItems.length === 32) {
    const mcx = rightX + rightW / 2;
    const mcy = rightY + 196;
    const circleRings = [
      { count: 6, radius: 44, box: 28, startIdx: 0 },
      { count: 10, radius: 85, box: 31, startIdx: 6 },
      { count: 16, radius: 127, box: 30, startIdx: 16 },
    ] as const;

    // 法阵同心圆轨道
    ctx.save();
    for (const r of [24, 44, 65, 85, 106, 127, 146, 154]) {
      ctx.beginPath();
      ctx.arc(mcx, mcy, r, 0, Math.PI * 2);
      ctx.strokeStyle = r === 154 || r === 24 ? 'rgba(183, 132, 247, 0.45)' : 'rgba(148, 163, 184, 0.2)';
      ctx.lineWidth = r === 154 ? 1.2 : 0.8;
      ctx.stroke();
    }

    // 中心六芒星
    for (const baseDeg of [-90, 90]) {
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const rad = ((baseDeg + i * 120) * Math.PI) / 180;
        const px = mcx + Math.cos(rad) * 18;
        const py = mcy + Math.sin(rad) * 18;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = baseDeg === -90 ? 'rgba(96, 217, 250, 0.6)' : 'rgba(235, 128, 245, 0.6)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    ctx.restore();

    for (const ring of circleRings) {
      for (let i = 0; i < ring.count; i++) {
        const it = sigilItems[ring.startIdx + i];
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / ring.count;
        const nx = mcx + Math.cos(ang) * ring.radius;
        const ny = mcy + Math.sin(ang) * ring.radius;

        ctx.save();
        ctx.beginPath();
        ctx.arc(nx, ny, ring.box / 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(15, 19, 34, 0.9)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(183, 132, 247, 0.28)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.restore();

        drawPatternInBox(
          ctx,
          it.sig,
          it.startDir,
          nx - ring.box / 2,
          ny - ring.box / 2,
          ring.box,
          ring.box,
          {
            tail: [96, 217, 250],
            head: [235, 128, 245],
            strokeScale: 0.72,
            showStart: false,
          },
        );
      }
    }
  }

  ctx.fillStyle = '#7d86a4';
  ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`SIGIL: ${opts.publicSigil32.slice(0, 16)}…${opts.publicSigil32.slice(-8)}`, rightX + 20, rightY + rightH - 16);

  // 5. 底部角序列明文备份区
  const botX = 54;
  const botY = 582;
  const botW = W - 108;
  const botH = 112;
  roundRectPath(ctx, botX, botY, botW, botH, 14);
  ctx.fillStyle = 'rgba(10, 13, 24, 0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(183, 132, 247, 0.24)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#7d86a4';
  ctx.font = '600 13px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(
    '笔顺备份（可直接拖入本图登录；若图片被转发压缩，可粘贴下方文字恢复）：',
    botX + 18,
    botY + 28,
  );

  ctx.fillStyle = '#eef0f8';
  ctx.font = '500 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const secretText = opts.canonicalSecret;
  const maxLineChars = 98;
  const lines: string[] = [];
  for (let i = 0; i < secretText.length; i += maxLineChars) {
    lines.push(secretText.slice(i, i + maxLineChars));
  }
  lines.slice(0, 3).forEach((line, idx) => {
    ctx.fillText(line, botX + 18, botY + 56 + idx * 20);
  });

  // 6. 导出 PNG 并注入 tEXt 元数据块
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG 导出失败'));
    }, 'image/png');
  });
  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  const enhancedBytes = injectCredentialChunks(rawBytes, {
    secret: opts.canonicalSecret,
    sigil: opts.publicSigil32,
    edition: opts.edition,
    vocabVersion: VOCAB_VERSION,
  });

  const copy = new Uint8Array(enhancedBytes.byteLength);
  copy.set(enhancedBytes);
  return new Blob([copy.buffer], { type: 'image/png' });
}
