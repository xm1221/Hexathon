import React, { useMemo } from 'react';
import {
  anglesFromSignature,
  buildReadableSegments,
  coordToPx,
  findDupIndices,
  patternPoints,
} from '@hexcasting-cn/hex-renderer';
import { sigilHexToItems, type VocabItem } from '../shared/vocab';

interface SigilMatrixProps {
  sigilHex: string;
  compact?: boolean;
  className?: string;
  label?: string;
}

const VIEW_SIZE = 440;
const CX = VIEW_SIZE / 2;
const CY = VIEW_SIZE / 2;

// 三层同心圆法阵配置：内环 6 + 中环 10 + 外环 16 = 32 枚原版 Hex Casting 图案
const RINGS = [
  { count: 6, radius: 58, nodeRadius: 19, startIdx: 0 },
  { count: 10, radius: 112, nodeRadius: 21, startIdx: 6 },
  { count: 16, radius: 168, nodeRadius: 20, startIdx: 16 },
] as const;

const TAIL_RGB: [number, number, number] = [96, 217, 250];
const HEAD_RGB: [number, number, number] = [235, 128, 245];

function lerpRgb(t: number): string {
  const r = Math.round(TAIL_RGB[0] + (HEAD_RGB[0] - TAIL_RGB[0]) * t);
  const g = Math.round(TAIL_RGB[1] + (HEAD_RGB[1] - TAIL_RGB[1]) * t);
  const b = Math.round(TAIL_RGB[2] + (HEAD_RGB[2] - TAIL_RGB[2]) * t);
  return `rgb(${r},${g},${b})`;
}

interface ProjectedPattern {
  segs: Array<{ x1: number; y1: number; x2: number; y2: number; color: string }>;
  start: [number, number] | null;
  strokeWidth: number;
}

function projectPatternToCircle(
  item: VocabItem,
  cx: number,
  cy: number,
  maxRadius: number,
): ProjectedPattern {
  const angles = anglesFromSignature(item.sig) ?? [];
  const pts = patternPoints(item.startDir, angles);
  const dup = findDupIndices(pts);
  const px = pts.map(([q, r]) => coordToPx(q, r, 10));

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of px) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const mx = (minX + maxX) / 2;
  const my = (minY + maxY) / 2;
  let farthest = 1;
  for (const [x, y] of px) {
    const d = Math.hypot(x - mx, y - my);
    if (d > farthest) farthest = d;
  }

  const usableR = maxRadius * 0.72;
  const scale = usableR / farthest;
  const tx = (x: number) => cx + (x - mx) * scale;
  const ty = (y: number) => cy + (y - my) * scale;

  const rawSegs = buildReadableSegments(px, dup, 0.14);
  const denom = Math.max(1, rawSegs.length - 1);
  const segs = rawSegs.map((s) => ({
    x1: tx(s.x1),
    y1: ty(s.y1),
    x2: tx(s.x2),
    y2: ty(s.y2),
    color: lerpRgb(rawSegs.length <= 1 ? 0.5 : s.index / denom),
  }));

  return {
    segs,
    start: px.length > 0 ? [tx(px[0][0]), ty(px[0][1])] : null,
    strokeWidth: Math.max(1.25, Math.min(2.1, maxRadius * 0.085)),
  };
}

function hexPolygonPoints(cx: number, cy: number, radius: number, rotDeg = -90): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const rad = ((rotDeg + i * 60) * Math.PI) / 180;
    pts.push(`${(cx + Math.cos(rad) * radius).toFixed(1)},${(cy + Math.sin(rad) * radius).toFixed(1)}`);
  }
  return pts.join(' ');
}

function trianglePoints(cx: number, cy: number, radius: number, rotDeg: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 3; i++) {
    const rad = ((rotDeg + i * 120) * Math.PI) / 180;
    pts.push(`${(cx + Math.cos(rad) * radius).toFixed(1)},${(cy + Math.sin(rad) * radius).toFixed(1)}`);
  }
  return pts.join(' ');
}

/** 渲染三层圆形法阵公开印记（仅使用原版 Hex Casting 图案） */
export function SigilMatrix({ sigilHex, compact = false, className = '', label }: SigilMatrixProps) {
  const nodes = useMemo(() => {
    const items = sigilHexToItems(sigilHex);
    if (items.length !== 32) return [];

    const out: Array<{
      idx: number;
      item: VocabItem;
      x: number;
      y: number;
      nodeRadius: number;
      projected: ProjectedPattern;
    }> = [];

    for (const ring of RINGS) {
      for (let i = 0; i < ring.count; i++) {
        const idx = ring.startIdx + i;
        const item = items[idx];
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / ring.count;
        const x = CX + Math.cos(angle) * ring.radius;
        const y = CY + Math.sin(angle) * ring.radius;
        out.push({
          idx,
          item,
          x,
          y,
          nodeRadius: ring.nodeRadius,
          projected: projectPatternToCircle(item, x, y, ring.nodeRadius),
        });
      }
    }
    return out;
  }, [sigilHex]);

  const ticks = useMemo(() => {
    const arr: Array<{ x1: number; y1: number; x2: number; y2: number; major: boolean }> = [];
    for (let i = 0; i < 60; i++) {
      const rad = ((i * 6 - 90) * Math.PI) / 180;
      const major = i % 5 === 0;
      const rIn = major ? 198 : 203;
      const rOut = 211;
      arr.push({
        x1: CX + Math.cos(rad) * rIn,
        y1: CY + Math.sin(rad) * rIn,
        x2: CX + Math.cos(rad) * rOut,
        y2: CY + Math.sin(rad) * rOut,
        major,
      });
    }
    return arr;
  }, []);

  if (nodes.length !== 32) {
    return null;
  }

  return (
    <div
      className={`sigil-slate-bg flex flex-col items-center justify-center rounded-2xl border border-white/10 ${
        compact ? 'p-3' : 'p-4 sm:p-5'
      } ${className}`}
      aria-label={label || '公开印记法阵'}
    >
      <svg
        viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
        className={`w-full h-auto select-none ${compact ? 'max-w-[200px]' : 'max-w-[360px]'}`}
        role="img"
        aria-label={label || '多层圆形公开印记法阵'}
      >
        <defs>
          <radialGradient id="hex-sigil-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#a855f7" stopOpacity="0.24" />
            <stop offset="55%" stopColor="#38bdf8" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#0f1322" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="hex-sigil-core" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#60d9fa" />
            <stop offset="100%" stopColor="#eb80f5" />
          </linearGradient>
        </defs>

        {/* 背景柔光 */}
        <circle cx={CX} cy={CY} r={212} fill="url(#hex-sigil-glow)" />

        {/* 外圈刻度与法阵轨道线 */}
        <circle cx={CX} cy={CY} r={212} fill="none" stroke="rgba(183, 132, 247, 0.36)" strokeWidth={1.2} />
        <circle cx={CX} cy={CY} r={195} fill="none" stroke="rgba(148, 163, 184, 0.2)" strokeWidth={0.9} />
        <circle cx={CX} cy={CY} r={168} fill="none" stroke="rgba(183, 132, 247, 0.2)" strokeWidth={0.8} strokeDasharray="3 5" />
        <circle cx={CX} cy={CY} r={141} fill="none" stroke="rgba(148, 163, 184, 0.22)" strokeWidth={0.9} />
        <circle cx={CX} cy={CY} r={112} fill="none" stroke="rgba(96, 217, 250, 0.22)" strokeWidth={0.8} strokeDasharray="2 4" />
        <circle cx={CX} cy={CY} r={85} fill="none" stroke="rgba(148, 163, 184, 0.22)" strokeWidth={0.9} />
        <circle cx={CX} cy={CY} r={58} fill="none" stroke="rgba(235, 128, 245, 0.22)" strokeWidth={0.8} />
        <circle cx={CX} cy={CY} r={34} fill="none" stroke="rgba(183, 132, 247, 0.45)" strokeWidth={1.1} />

        {/* 60 刻度线 */}
        {ticks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1.toFixed(1)}
            y1={t.y1.toFixed(1)}
            x2={t.x2.toFixed(1)}
            y2={t.y2.toFixed(1)}
            stroke={t.major ? 'rgba(183, 132, 247, 0.55)' : 'rgba(148, 163, 184, 0.22)'}
            strokeWidth={t.major ? 1.2 : 0.7}
          />
        ))}

        {/* 六芒星中心阵纹 */}
        <polygon
          points={hexPolygonPoints(CX, CY, 30, -90)}
          fill="rgba(15, 19, 34, 0.65)"
          stroke="url(#hex-sigil-core)"
          strokeWidth={1.1}
          opacity={0.78}
        />
        <polygon
          points={trianglePoints(CX, CY, 25, -90)}
          fill="none"
          stroke="rgba(96, 217, 250, 0.55)"
          strokeWidth={0.9}
        />
        <polygon
          points={trianglePoints(CX, CY, 25, 90)}
          fill="none"
          stroke="rgba(235, 128, 245, 0.55)"
          strokeWidth={0.9}
        />
        <circle cx={CX} cy={CY} r={3.5} fill="url(#hex-sigil-core)" />

        {/* 三层 32 枚原版咒法图案节点 */}
        {nodes.map((node) => (
          <g key={`${node.idx}-${node.item.id}`}>
            <title>{`${node.item.nameZh} (${node.item.nameEn})`}</title>
            <circle
              cx={node.x.toFixed(1)}
              cy={node.y.toFixed(1)}
              r={node.nodeRadius}
              fill="rgba(15, 19, 34, 0.88)"
              stroke="rgba(183, 132, 247, 0.28)"
              strokeWidth={0.9}
            />
            {node.projected.segs.map((s, si) => (
              <g key={si}>
                <line
                  x1={s.x1.toFixed(1)}
                  y1={s.y1.toFixed(1)}
                  x2={s.x2.toFixed(1)}
                  y2={s.y2.toFixed(1)}
                  stroke={s.color}
                  strokeWidth={(node.projected.strokeWidth * 2.1).toFixed(2)}
                  strokeLinecap="round"
                  opacity={0.25}
                />
                <line
                  x1={s.x1.toFixed(1)}
                  y1={s.y1.toFixed(1)}
                  x2={s.x2.toFixed(1)}
                  y2={s.y2.toFixed(1)}
                  stroke={s.color}
                  strokeWidth={node.projected.strokeWidth.toFixed(2)}
                  strokeLinecap="round"
                />
              </g>
            ))}
            {node.projected.start && (
              <circle
                cx={node.projected.start[0].toFixed(1)}
                cy={node.projected.start[1].toFixed(1)}
                r={(node.projected.strokeWidth * 1.1).toFixed(2)}
                fill="#38bdf8"
              />
            )}
          </g>
        ))}
      </svg>

      {!compact && (
        <div className="mt-2 flex w-full items-center justify-between text-[11px] text-slate-400">
          <span>公开印记</span>
          <span className="font-mono opacity-75">
            {sigilHex.slice(0, 12)}…{sigilHex.slice(-6)}
          </span>
        </div>
      )}
    </div>
  );
}
