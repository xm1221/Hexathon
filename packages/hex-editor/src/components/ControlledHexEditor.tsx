import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { EditorState, Compartment, Transaction } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  drawSelection,
  placeholder,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown as markdownLang } from '@codemirror/lang-markdown';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { searchKeymap } from '@codemirror/search';
import { bracketMatching } from '@codemirror/language';
import {
  BookOpen,
  Code2,
  ExternalLink,
  FolderOpen,
  Layers,
  ListOrdered,
  PenTool,
  Sparkles,
} from 'lucide-react';
import { renderHexMarkdown, type HexIndex } from '@hexcasting-cn/hex-renderer';
import { hydrateHexContent, loadHexData } from '@hexcasting-cn/hex-renderer/hydrate';
import { createHexCompletionSource } from '../completions';
import { createHexLinter } from '../linter';
import { parseFrontmatterMarkdown } from '../storage';
import { HexBookPickerModal, HexIotaBuilderModal, HexStaffPickerModal } from './HexStaffPicker';

export interface ControlledHexEditorProps {
  value: string;
  onChange: (next: string) => void;
  title?: string;
  author?: string;
  readOnly?: boolean;
  editorUrl?: string;
  onImportMeta?: (meta: { title?: string; description?: string }) => void;
}

const themeCompartment = new Compartment();

function buildCmTheme(isDark: boolean) {
  return EditorView.theme(
    {
      '&': { backgroundColor: 'transparent', color: 'var(--hex-ink)', fontSize: '14px' },
      '.cm-content': { caretColor: 'var(--hex-brand)', minHeight: '380px' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--hex-brand)' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: isDark ? 'rgba(183, 132, 247, 0.25)' : 'rgba(126, 58, 242, 0.16)',
      },
      '.cm-activeLine': {
        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(126, 58, 242, 0.035)',
      },
      '.cm-tooltip': {
        backgroundColor: 'var(--hex-surface-elevated)',
        color: 'var(--hex-ink)',
        border: '1px solid var(--hex-border)',
        borderRadius: '10px',
        boxShadow: '0 10px 30px rgba(0,0,0,0.18)',
      },
    },
    { dark: isDark },
  );
}

const SPELL_SNIPPET = `\n\`\`\`hex\n// 法术示例\nhexcasting:get_caster\nhexcasting:entity_pos/eye\nNumerical Reflection: 5\n\`\`\`\n`;
const STACK_SNIPPET = `\n\`\`\`hexstack\n+ vec_0_64_0 # 新入栈\n- jump       # 消耗\n\`\`\`\n`;
const TRACE_SNIPPET = `\n\`\`\`hextrace\nstep: hexcasting:get_caster | 意识之精思\nstack:\n+ entity_施法者\n---\nstep: hexcasting:entity_pos/eye | 指南针之纯化\nstack:\n- entity_施法者\n+ vec_0_65.6_0\n\`\`\`\n`;

export function ControlledHexEditor({
  value,
  onChange,
  title = '',
  author = '',
  readOnly = false,
  editorUrl = 'https://hexcasting.cn/editor/',
  onImportMeta,
}: ControlledHexEditorProps) {
  const [mode, setMode] = useState<'edit' | 'split' | 'preview'>('split');
  const [hexIndex, setHexIndex] = useState<HexIndex | null>(null);
  const [staffOpen, setStaffOpen] = useState(false);
  const [bookOpen, setBookOpen] = useState(false);
  const [iotaOpen, setIotaOpen] = useState(false);

  const cmHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const indexRef = useRef<HexIndex | null>(null);
  const onChangeRef = useRef(onChange);
  const suppressRef = useRef(false);

  indexRef.current = hexIndex;
  onChangeRef.current = onChange;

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

  useEffect(() => {
    const host = cmHostRef.current;
    if (!host) return;
    const isDark = document.documentElement.classList.contains('dark');
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        bracketMatching(),
        markdownLang(),
        autocompletion({ override: [createHexCompletionSource(() => indexRef.current)] }),
        createHexLinter(() => indexRef.current),
        EditorState.readOnly.of(readOnly),
        placeholder(
          '撰写参赛法术与讲解文档，支持 :pat[、:book[、:iota[ 以及 ```hex / ```hexstack / ```hextrace 代码块（与 hexcasting.cn/editor 100% 样式一致）',
        ),
        keymap.of([
          ...completionKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        EditorView.lineWrapping,
        themeCompartment.of(buildCmTheme(isDark)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !suppressRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    const mo = new MutationObserver(() => {
      const nextDark = document.documentElement.classList.contains('dark');
      view.dispatch({ effects: themeCompartment.reconfigure(buildCmTheme(nextDark)) });
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    return () => {
      mo.disconnect();
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cur = view.state.doc.toString();
    if (cur === value) return;
    suppressRef.current = true;
    view.dispatch({
      changes: { from: 0, to: cur.length, insert: value },
      annotations: Transaction.addToHistory.of(false),
    });
    suppressRef.current = false;
  }, [value]);

  const insertSnippet = useCallback(
    (snippet: string) => {
      const view = viewRef.current;
      if (!view) {
        onChangeRef.current(value + snippet);
        return;
      }
      const sel = view.state.selection.main;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: snippet },
        selection: { anchor: sel.from + snippet.length },
      });
      view.focus();
    },
    [value],
  );

  const previewHtml = useMemo(() => {
    try {
      return renderHexMarkdown(value, {
        marked,
        index: hexIndex,
        pxPerStep: 14,
        inlinePxPerStep: 11,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return `<p class="hex-token-missing">预览解析异常：${msg.replace(/[&<>]/g, '')}</p>`;
    }
  }, [value, hexIndex]);

  useEffect(() => {
    const el = previewRef.current;
    if (!el) return;
    return hydrateHexContent(el, {
      index: hexIndex,
      patternUrlBase: 'https://hexcasting.cn/patterns',
    });
  }, [previewHtml, hexIndex, mode]);

  const handleImportMd = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseFrontmatterMarkdown(text, file.name);
    onChange(parsed.body ?? text);
    onImportMeta?.({ title: parsed.title, description: parsed.description });
    e.target.value = '';
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface-elevated">
      <input
        ref={fileInputRef}
        type="file"
        accept=".md,.mdx,text/markdown"
        hidden
        onChange={handleImportMd}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-soft/70 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {!readOnly && (
            <>
              <button
                type="button"
                onClick={() => setStaffOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-elevated hover:text-brand"
              >
                <PenTool className="h-3.5 w-3.5" /> 图案/手绘
              </button>
              <button
                type="button"
                onClick={() => setBookOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-elevated hover:text-brand"
              >
                <BookOpen className="h-3.5 w-3.5" /> 手册引用
              </button>
              <button
                type="button"
                onClick={() => setIotaOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-elevated hover:text-brand"
              >
                <Sparkles className="h-3.5 w-3.5" /> Iota
              </button>
              <button
                type="button"
                onClick={() => insertSnippet(SPELL_SNIPPET)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-elevated hover:text-brand"
              >
                <Code2 className="h-3.5 w-3.5" /> 法术块
              </button>
              <button
                type="button"
                onClick={() => insertSnippet(STACK_SNIPPET)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-elevated hover:text-brand"
              >
                <Layers className="h-3.5 w-3.5" /> 栈快照
              </button>
              <button
                type="button"
                onClick={() => insertSnippet(TRACE_SNIPPET)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-elevated hover:text-brand"
              >
                <ListOrdered className="h-3.5 w-3.5" /> 分步推演
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-elevated hover:text-brand"
              >
                <FolderOpen className="h-3.5 w-3.5" /> 导入 .md
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-surface-elevated p-0.5 text-xs">
            {(['edit', 'split', 'preview'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  mode === m ? 'bg-brand-soft text-brand' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {m === 'edit' ? '编辑' : m === 'split' ? '分屏' : '预览'}
              </button>
            ))}
          </div>
          <a
            href={editorUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-xs text-ink-muted hover:border-brand-border hover:text-brand"
            title="前往完整版 hexcasting.cn/editor 撰写后再导入 .md"
          >
            完整编辑器 <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      <div
        className={`grid min-h-[440px] ${
          mode === 'split'
            ? 'grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border'
            : 'grid-cols-1'
        }`}
      >
        <div
          className="max-h-[680px] overflow-auto bg-surface-elevated"
          style={mode === 'preview' ? { display: 'none' } : undefined}
        >
          <div ref={cmHostRef} className="h-full" />
        </div>

        <div
          ref={previewRef}
          className="max-h-[680px] overflow-auto bg-surface/40 p-5 sm:p-6"
          style={mode === 'edit' ? { display: 'none' } : undefined}
        >
          {(title || author) && (
            <header className="mb-5 border-b border-border pb-3">
              {author && <div className="text-xs text-ink-muted">{author} · 实时预览</div>}
              {title && <h2 className="mt-1 text-xl font-bold text-ink">{title}</h2>}
            </header>
          )}
          <div className="hex-prose" dangerouslySetInnerHTML={{ __html: previewHtml }} />
        </div>
      </div>

      <HexStaffPickerModal
        open={staffOpen}
        index={hexIndex}
        onClose={() => setStaffOpen(false)}
        onInsert={insertSnippet}
      />
      <HexBookPickerModal
        open={bookOpen}
        index={hexIndex}
        onClose={() => setBookOpen(false)}
        onInsert={insertSnippet}
      />
      <HexIotaBuilderModal
        open={iotaOpen}
        index={hexIndex}
        onClose={() => setIotaOpen(false)}
        onInsert={insertSnippet}
      />
    </div>
  );
}
