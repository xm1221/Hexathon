import React, { useMemo } from 'react';
import { anglesFromSignature, renderPatternGlyphSvg } from '@hexcasting-cn/hex-renderer';
import { sigilHexToItems } from '../shared/vocab';

interface SigilMatrixProps {
  sigilHex: string;
  compact?: boolean;
  className?: string;
  label?: string;
}

/**
 * 渲染 32 位公开图案阵（8×4），由 SHA256("sigil:" + masterKey) 逐字节映射 256 词表生成。
 */
export function SigilMatrix({ sigilHex, compact = false, className = '', label }: SigilMatrixProps) {
  const glyphs = useMemo(() => {
    const items = sigilHexToItems(sigilHex);
    const pxPerStep = compact ? 5.2 : 9.2;
    return items.map((item, idx) => {
      const angles = anglesFromSignature(item.sig) ?? [];
      const svg = renderPatternGlyphSvg(item.startDir, angles, {
        pxPerStep,
        compact: true,
      });
      return { item, idx, svg };
    });
  }, [sigilHex, compact]);

  if (glyphs.length !== 32) {
    return null;
  }

  return (
    <div
      className={`sigil-slate-bg rounded-xl border border-white/10 ${compact ? 'p-2' : 'p-3.5'} ${className}`}
      style={{
        ['--hex-pat-tail' as string]: '#60d9fa',
        ['--hex-pat-head' as string]: '#eb80f5',
        ['--hex-pat-dot' as string]: 'rgba(226, 236, 255, 0.72)',
        ['--hex-pat-start' as string]: '#38bdf8',
        ['--hex-pat-glow-opacity' as string]: '0.32',
      }}
      aria-label={label || '32 位公开图案阵'}
    >
      <div className={`grid grid-cols-8 ${compact ? 'gap-1' : 'gap-2'}`}>
        {glyphs.map(({ item, idx, svg }) => (
          <div
            key={`${idx}-${item.id}`}
            title={`#${idx + 1} ${item.nameZh} (${item.nameEn}) · ${item.sig}`}
            className={`flex items-center justify-center rounded-md bg-white/[0.03] transition-colors hover:bg-white/[0.09] ${
              compact ? 'h-6 w-full' : 'h-11 w-full p-1'
            }`}
          >
            <div
              className="flex items-center justify-center max-w-full max-h-full [&>svg]:max-w-full [&>svg]:max-h-full [&>svg]:h-auto [&>svg]:w-auto"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>
        ))}
      </div>
      {!compact && (
        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
          <span>8×4 公开图案阵 · 唯一作者印记（不可反推私钥）</span>
          <span className="truncate opacity-75">{sigilHex.slice(0, 16)}…{sigilHex.slice(-8)}</span>
        </div>
      )}
    </div>
  );
}
