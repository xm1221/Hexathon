import React, { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { renderHexMarkdown, type HexIndex } from '@hexcasting-cn/hex-renderer';
import { hydrateHexContent, loadHexData } from '@hexcasting-cn/hex-renderer/hydrate';

interface HexMarkdownPreviewProps {
  markdown: string;
  className?: string;
}

export function HexMarkdownPreview({ markdown, className = '' }: HexMarkdownPreviewProps) {
  const [hexIndex, setHexIndex] = useState<HexIndex | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    loadHexData({
      patternsUrl: '/pattern-data/patterns.json',
      bookEntriesUrl: '/pattern-data/book-entries.json',
    }).then((idx) => {
      if (alive) setHexIndex(idx);
    });
    return () => {
      alive = false;
    };
  }, []);

  const html = useMemo(() => {
    try {
      return renderHexMarkdown(markdown, {
        marked,
        index: hexIndex,
        pxPerStep: 14,
        inlinePxPerStep: 11,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return `<p class="hex-token-missing">文档渲染失败：${msg.replace(/[&<>]/g, '')}</p>`;
    }
  }, [markdown, hexIndex]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    return hydrateHexContent(el, {
      index: hexIndex,
      patternUrlBase: 'https://hexcasting.cn/patterns',
    });
  }, [html, hexIndex]);

  return (
    <div
      ref={containerRef}
      className={`hex-prose ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
