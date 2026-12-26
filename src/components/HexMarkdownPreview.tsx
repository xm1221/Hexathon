import React, { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { renderHexMarkdown, type HexIndex } from '@hexcasting-cn/hex-renderer';
import { hydrateHexContent, loadHexData } from '@hexcasting-cn/hex-renderer/hydrate';

let purifyHookInstalled = false;
function ensurePurifyHooks() {
  if (purifyHookInstalled || typeof window === 'undefined') return;
  purifyHookInstalled = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node instanceof Element && node.tagName === 'A') {
      if (node.getAttribute('target') === '_blank') {
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
  });
}

function sanitizeHexHtml(rawHtml: string): string {
  if (typeof window === 'undefined') return rawHtml;
  ensurePurifyHooks();
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true, svg: true },
    ADD_ATTR: ['hidden', 'tabindex', 'target', 'rel'],
    FORBID_TAGS: [
      'style',
      'foreignObject',
      'form',
      'input',
      'textarea',
      'select',
      'option',
      'iframe',
      'object',
      'embed',
    ],
    FORBID_ATTR: ['srcdoc'],
  });
}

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
      const raw = renderHexMarkdown(markdown, {
        marked,
        index: hexIndex,
        pxPerStep: 14,
        inlinePxPerStep: 11,
      });
      return sanitizeHexHtml(raw);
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
