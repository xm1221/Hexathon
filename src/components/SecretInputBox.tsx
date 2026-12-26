import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Crosshair,
  Dices,
  FileImage,
  PenTool,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  anglesFromSignature,
  renderPatternGlyphSvg,
} from '@hexcasting-cn/hex-renderer';
import {
  HexStaffGrid,
  type HexStaffGridRef,
  type ResolvedPattern,
} from '@hexcasting-cn/hex-renderer/staff-grid-react';
import {
  inspectPatternSecret,
  isValidHexAngleSequence,
  MIN_DISTINCT_PATTERNS,
  MIN_SECRET_PATTERNS,
} from '../shared/patternAuth';
import { findVocabBySig, generateRandomPatternSecret } from '../shared/vocab';
import { extractSecretFromPngFile } from '../lib/credentialCard';

type InputMode = 'draw' | 'png' | 'paste';

interface SecretInputBoxProps {
  value: string;
  onChange: (next: string) => void;
  defaultMode?: InputMode;
  allowGenerate?: boolean;
  onPngLoaded?: (meta: { secret: string; sigil: string; edition: string }) => void;
}

export function SecretInputBox({
  value,
  onChange,
  defaultMode = 'draw',
  allowGenerate = true,
  onPngLoaded,
}: SecretInputBoxProps) {
  const [mode, setMode] = useState<InputMode>(defaultMode);
  const [dragOver, setDragOver] = useState(false);
  const [boardHint, setBoardHint] = useState('');
  const [pngNotice, setPngNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const gridRef = useRef<HexStaffGridRef | null>(null);

  const inspection = useMemo(() => inspectPatternSecret(value), [value]);
  const invalidSet = useMemo(() => new Set(inspection.invalidIndices), [inspection.invalidIndices]);

  const glyphs = useMemo(() => {
    return inspection.patterns.map((sig, idx) => {
      const valid = !invalidSet.has(idx);
      const vocab = valid ? findVocabBySig(sig) : undefined;
      const angles = valid ? anglesFromSignature(sig) ?? [] : [];
      const svg = valid
        ? renderPatternGlyphSvg(vocab?.startDir ?? 1, angles, {
            pxPerStep: 8.2,
            compact: true,
          })
        : '';
      return { sig, idx, valid, vocab, svg };
    });
  }, [inspection.patterns, invalidSet]);

  const appendPattern = useCallback(
    (sig: string) => {
      const clean = sig.trim().toLowerCase();
      if (!clean || !isValidHexAngleSequence(clean)) {
        setBoardHint('请至少画出一段折线，且不要重复经过同一条边');
        return;
      }
      setBoardHint('');
      const next = [...inspection.patterns, clean].join('|');
      onChange(next);
    },
    [inspection.patterns, onChange],
  );

  const handlePatternDrawn = useCallback(
    (resolved: ResolvedPattern) => {
      const sig = (resolved.pattern.signature || '').toLowerCase();
      if (!sig) {
        setBoardHint('单条直线无法构成笔顺，请至少画出一处转折');
      } else {
        appendPattern(sig);
      }
      // 画完一枚后清空画板，方便连续绘制下一枚
      setTimeout(() => {
        gridRef.current?.clearPatterns();
      }, 120);
    },
    [appendPattern],
  );

  const handleRemoveAt = (idx: number) => {
    const next = inspection.patterns.filter((_, i) => i !== idx);
    onChange(next.join('|'));
  };

  const handleUndo = () => {
    if (inspection.patterns.length === 0) return;
    onChange(inspection.patterns.slice(0, -1).join('|'));
  };

  const handleRandomGenerate = () => {
    const picked = generateRandomPatternSecret(MIN_SECRET_PATTERNS);
    onChange(picked.map((p) => p.sig).join('|'));
    setBoardHint('');
    setPngNotice(null);
  };

  const handleRandomFill = () => {
    const need = Math.max(1, MIN_SECRET_PATTERNS - inspection.patterns.length);
    const pool = generateRandomPatternSecret(Math.max(8, need));
    const additions = pool.slice(0, need).map((p) => p.sig);
    onChange([...inspection.patterns, ...additions].join('|'));
    setBoardHint('');
  };

  const handlePngFile = async (file: File) => {
    setPngNotice(null);
    const meta = await extractSecretFromPngFile(file);
    if (!meta) {
      setPngNotice({
        ok: false,
        text: '无法从该图片读取图案密钥，请确认是原图凭证卡，或切换「粘贴笔顺」输入卡片底部的文字。',
      });
      return;
    }
    onChange(meta.secret);
    setPngNotice({ ok: true, text: '已读取凭证卡' });
    onPngLoaded?.(meta);
  };

  const handleCopy = async () => {
    const text = inspection.ok ? inspection.canonical : value.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const staffSettings = useMemo(() => ({ dotsMode: 'all' as const, gridZoom: 0.85 }), []);

  return (
    <div className="space-y-4">
      {/* 模式切换 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-border bg-surface-soft p-1 text-xs">
          <button
            type="button"
            onClick={() => setMode('draw')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors ${
              mode === 'draw' ? 'bg-surface-elevated text-brand shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <PenTool className="h-3.5 w-3.5" /> 手绘画板
          </button>
          <button
            type="button"
            onClick={() => setMode('png')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors ${
              mode === 'png' ? 'bg-surface-elevated text-brand shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <FileImage className="h-3.5 w-3.5" /> 凭证卡 PNG
          </button>
          <button
            type="button"
            onClick={() => setMode('paste')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors ${
              mode === 'paste' ? 'bg-surface-elevated text-brand shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <ClipboardPaste className="h-3.5 w-3.5" /> 粘贴笔顺
          </button>
        </div>

        {/* 快捷随机按钮（仅创建态显示） */}
        {allowGenerate && (
          <div className="flex items-center gap-1.5">
            {inspection.count > 0 && inspection.count < MIN_SECRET_PATTERNS && (
              <button
                type="button"
                onClick={handleRandomFill}
                className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-soft px-2.5 py-1.5 text-xs font-semibold text-brand hover:opacity-90"
              >
                <Dices className="h-3.5 w-3.5" /> 随机补足 8 枚
              </button>
            )}
            <button
              type="button"
              onClick={handleRandomGenerate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink hover:border-brand-border hover:text-brand"
            >
              <Dices className="h-3.5 w-3.5" /> 随机生成 8 枚
            </button>
          </div>
        )}
      </div>

      {/* 模式 1：内联法杖画板（HexStaffGrid） */}
      {mode === 'draw' && (
        <div className="overflow-hidden rounded-2xl border border-border bg-slate-board">
          <HexStaffGrid
            ref={gridRef}
            singlePatternMode
            height={260}
            settings={staffSettings}
            onPatternDrawn={handlePatternDrawn}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/25 px-3.5 py-2 text-xs text-slate-300">
            <span className={boardHint ? 'text-amber-300' : 'text-slate-400'}>
              {boardHint || '按住左键拖画图案，松手自动加入下方密钥队列 · 右键平移 · 滚轮缩放'}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => gridRef.current?.resetPanAndZoom()}
                className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10"
              >
                <Crosshair className="h-3 w-3" /> 重置视角
              </button>
              <button
                type="button"
                disabled={inspection.count === 0}
                onClick={handleUndo}
                className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
              >
                <Undo2 className="h-3 w-3" /> 撤销上一枚
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 模式 2：凭证卡 PNG 拖放 */}
      {mode === 'png' && (
        <div className="space-y-2.5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={async (e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) await handlePngFile(file);
            }}
            className={`flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
              dragOver
                ? 'border-brand bg-brand-soft'
                : 'border-border bg-surface-soft/50 hover:border-brand-border'
            }`}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/png"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) await handlePngFile(f);
                e.target.value = '';
              }}
            />
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <FileImage className="h-5 w-5" />
            </span>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-ink">拖入凭证卡 PNG</div>
              <div className="text-xs text-ink-muted">图片仅在本地解析，不会上传到服务器</div>
            </div>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-elevated px-4 py-2 text-xs font-semibold text-ink hover:border-brand-border hover:text-brand"
            >
              <Upload className="h-3.5 w-3.5" /> 选择文件
            </button>
          </div>

          {pngNotice && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs ${
                pngNotice.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }`}
            >
              {pngNotice.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{pngNotice.text}</span>
            </div>
          )}
        </div>
      )}

      {/* 模式 3：粘贴笔顺文本 */}
      {mode === 'paste' && (
        <textarea
          rows={3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="粘贴 8 个及以上笔顺（如 qaq|waaw|wqaqw|... 或从 hexcasting.cn/editor 复制的图案列表）"
          className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 font-mono text-sm text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none"
        />
      )}

      {/* 密钥队列状态栏 + 可视化图案条 */}
      <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold border ${
                inspection.count >= MIN_SECRET_PATTERNS
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border bg-surface-elevated text-ink-muted'
              }`}
            >
              数量 {inspection.count} / ≥{MIN_SECRET_PATTERNS}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold border ${
                inspection.uniqueCount >= MIN_DISTINCT_PATTERNS
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border bg-surface-elevated text-ink-muted'
              }`}
            >
              不同图案 {inspection.uniqueCount} / ≥{MIN_DISTINCT_PATTERNS}
            </span>
            {inspection.ok && (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> 可用
              </span>
            )}
          </div>

          {inspection.count > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-ink-muted hover:text-ink"
              >
                <Copy className="h-3 w-3" /> {copied ? '已复制' : '复制笔顺'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setPngNotice(null);
                  setBoardHint('');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-ink-muted hover:text-rose-500"
              >
                <Trash2 className="h-3 w-3" /> 清空
              </button>
            </div>
          )}
        </div>

        {inspection.invalidIndices.length > 0 && inspection.error && (
          <div className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{inspection.error}</span>
          </div>
        )}

        {glyphs.length > 0 ? (
          <div
            className="sigil-slate-bg rounded-xl border border-white/10 p-2.5"
            style={{
              ['--hex-pat-tail' as string]: '#60d9fa',
              ['--hex-pat-head' as string]: '#eb80f5',
              ['--hex-pat-dot' as string]: 'rgba(226, 236, 255, 0.72)',
              ['--hex-pat-start' as string]: '#38bdf8',
              ['--hex-pat-glow-opacity' as string]: '0.32',
            }}
          >
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-1.5">
              {glyphs.map((g) => (
                <div
                  key={`${g.idx}-${g.sig}`}
                  title={g.vocab ? `${g.vocab.nameZh} (${g.sig})` : g.sig}
                  className={`group relative flex flex-col items-center justify-between rounded-lg p-1.5 ${
                    g.valid ? 'bg-white/[0.05]' : 'bg-rose-500/20 border border-rose-400/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleRemoveAt(g.idx)}
                    aria-label={`移除第 ${g.idx + 1} 个图案`}
                    className="absolute right-1 top-1 hidden group-hover:flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-slate-200 hover:bg-rose-500"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                  <div className="flex h-10 w-full items-center justify-center [&>svg]:max-h-full [&>svg]:max-w-full [&>svg]:h-auto [&>svg]:w-auto">
                    {g.valid ? (
                      <div dangerouslySetInnerHTML={{ __html: g.svg }} />
                    ) : (
                      <span className="text-[10px] text-rose-200">无效</span>
                    )}
                  </div>
                  <span className="mt-0.5 w-full truncate text-center font-mono text-[10px] text-slate-300">
                    {g.sig}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="py-4 text-center text-xs text-ink-faint">
            还没有图案 —— 在上方画板画出 8 个及以上图案，或点击「随机生成 8 枚」
          </div>
        )}
      </div>
    </div>
  );
}
