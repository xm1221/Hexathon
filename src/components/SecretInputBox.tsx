import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Dices,
  FileImage,
  PenTool,
  Trash2,
  Upload,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  anglesFromSignature,
  coordToPx,
  renderPatternGlyphSvg,
} from '@hexcasting-cn/hex-renderer';
import {
  canonicalizeDrawnCoords,
  MAX_SECRET_PATTERNS,
  MIN_DISTINCT_PATTERNS,
  MIN_SECRET_PATTERNS,
  parsePatternSecretInput,
} from '../shared/patternAuth';
import { findVocabBySig, generateRandomPatternSecret } from '../shared/vocab';
import { extractSecretFromPngFile } from '../lib/credentialCard';

interface SecretInputBoxProps {
  value: string;
  onChange: (next: string) => void;
  allowGenerate?: boolean;
  allowDraw?: boolean;
  placeholder?: string;
  onPngLoaded?: (meta: { secret: string; sigil: string; edition: string }) => void;
}

const GRID_RADIUS = 3;
const GRID_HEX_SIZE = 28;
const GRID_POINTS: Array<[number, number]> = [];
for (let q = -GRID_RADIUS; q <= GRID_RADIUS; q++) {
  for (let r = -GRID_RADIUS; r <= GRID_RADIUS; r++) {
    if (Math.abs(q + r) <= GRID_RADIUS) {
      GRID_POINTS.push([q, r]);
    }
  }
}

function HandDrawPatternModal({
  open,
  onClose,
  onAddPattern,
}: {
  open: boolean;
  onClose: () => void;
  onAddPattern: (sig: string) => void;
}) {
  const [coords, setCoords] = useState<Array<[number, number]>>([]);
  const [err, setErr] = useState('');

  if (!open) return null;

  const isNeighbor = (a: [number, number], b: [number, number]) => {
    const dq = b[0] - a[0];
    const dr = b[1] - a[1];
    return (
      (dq === 1 && dr === -1) ||
      (dq === 1 && dr === 0) ||
      (dq === 0 && dr === 1) ||
      (dq === -1 && dr === 1) ||
      (dq === -1 && dr === 0) ||
      (dq === 0 && dr === -1)
    );
  };

  const handlePointClick = (pt: [number, number]) => {
    setErr('');
    if (coords.length === 0) {
      setCoords([pt]);
      return;
    }
    const last = coords[coords.length - 1];
    if (last[0] === pt[0] && last[1] === pt[1]) return;
    if (!isNeighbor(last, pt)) {
      setErr('只能点击与上一个格点相邻的六边形格点');
      return;
    }
    // 禁止重叠边
    const ak = `${last[0]},${last[1]}`;
    const bk = `${pt[0]},${pt[1]}`;
    const targetEdge = ak < bk ? `${ak}|${bk}` : `${bk}|${ak}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const xk = `${coords[i][0]},${coords[i][1]}`;
      const yk = `${coords[i + 1][0]},${coords[i + 1][1]}`;
      const e = xk < yk ? `${xk}|${yk}` : `${yk}|${xk}`;
      if (e === targetEdge) {
        setErr('不能重复经过已绘制的边');
        return;
      }
    }
    setCoords([...coords, pt]);
  };

  const previewResult = coords.length >= 3 ? canonicalizeDrawnCoords(coords) : null;

  const handleConfirm = () => {
    const res = canonicalizeDrawnCoords(coords);
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    onAddPattern(res.sig);
    setCoords([]);
    setErr('');
    onClose();
  };

  const vbSize = 240;
  const cx = vbSize / 2;
  const cy = vbSize / 2;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface-elevated p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
          <div>
            <h3 className="text-base font-bold text-ink">六边形画板手绘图案</h3>
            <p className="text-xs text-ink-muted">依次点击相邻格点绘制单枚图案，自动按 6 旋转规范化</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-soft hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex flex-col items-center">
          <svg
            viewBox={`0 0 ${vbSize} ${vbSize}`}
            className="sigil-slate-bg w-full max-w-[300px] aspect-square rounded-xl border border-white/10 select-none"
          >
            {/* 已绘制线段 */}
            {coords.length >= 2 &&
              coords.slice(0, -1).map((a, idx) => {
                const b = coords[idx + 1];
                const [ax, ay] = coordToPx(a[0], a[1], GRID_HEX_SIZE);
                const [bx, by] = coordToPx(b[0], b[1], GRID_HEX_SIZE);
                return (
                  <line
                    key={idx}
                    x1={cx + ax}
                    y1={cy + ay}
                    x2={cx + bx}
                    y2={cy + by}
                    stroke="#b784f7"
                    strokeWidth={3.5}
                    strokeLinecap="round"
                  />
                );
              })}

            {/* 网格点 */}
            {GRID_POINTS.map(([q, r]) => {
              const [px, py] = coordToPx(q, r, GRID_HEX_SIZE);
              const last = coords[coords.length - 1];
              const isStart = coords.length > 0 && coords[0][0] === q && coords[0][1] === r;
              const isLast = last && last[0] === q && last[1] === r;
              const isNextCandidate = last && isNeighbor(last, [q, r]);
              return (
                <g
                  key={`${q},${r}`}
                  className="cursor-pointer"
                  onClick={() => handlePointClick([q, r])}
                >
                  <circle cx={cx + px} cy={cy + py} r={11} fill="transparent" />
                  <circle
                    cx={cx + px}
                    cy={cy + py}
                    r={isLast ? 5.5 : isStart ? 5 : isNextCandidate ? 4 : 2.8}
                    fill={
                      isLast
                        ? '#f472b6'
                        : isStart
                          ? '#38bdf8'
                          : isNextCandidate
                            ? 'rgba(183, 132, 247, 0.85)'
                            : 'rgba(203, 213, 225, 0.45)'
                    }
                  />
                </g>
              );
            })}
          </svg>

          <div className="mt-3 w-full rounded-lg border border-border bg-surface-soft px-3 py-2 text-xs">
            {previewResult?.ok ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-ink-muted">规范化角序列：</span>
                <code className="font-mono font-semibold text-brand">{previewResult.sig}</code>
              </div>
            ) : (
              <span className="text-ink-muted">已选 {coords.length} 个格点（至少连接 3 个格点）</span>
            )}
          </div>

          {err && <p className="mt-2 text-xs text-rose-500">{err}</p>}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCoords((c) => c.slice(0, -1));
                setErr('');
              }}
              disabled={coords.length === 0}
              className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-soft disabled:opacity-40"
            >
              撤销一步
            </button>
            <button
              type="button"
              onClick={() => {
                setCoords([]);
                setErr('');
              }}
              disabled={coords.length === 0}
              className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-soft disabled:opacity-40"
            >
              清空
            </button>
          </div>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!previewResult?.ok}
            className="rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-40"
          >
            加入私钥序列
          </button>
        </div>
      </div>
    </div>
  );
}

export function SecretInputBox({
  value,
  onChange,
  allowGenerate = true,
  allowDraw = true,
  placeholder = '粘贴角序列（如 qaq|waaw|wqaqw|...）或 hexcasting.cn/editor 导出的图案列表，也可直接拖入凭证卡 PNG',
  onPngLoaded,
}: SecretInputBoxProps) {
  const [genCount, setGenCount] = useState(10);
  const [dragOver, setDragOver] = useState(false);
  const [pngNotice, setPngNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [drawOpen, setDrawOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const parsed = useMemo(() => parsePatternSecretInput(value), [value]);

  const previewGlyphs = useMemo(() => {
    if (!parsed.ok) return [];
    return parsed.patterns.map((sig, idx) => {
      const vocab = findVocabBySig(sig);
      const angles = anglesFromSignature(sig) ?? [];
      const svg = renderPatternGlyphSvg(vocab?.startDir ?? 1, angles, {
        pxPerStep: 8.5,
        compact: true,
      });
      return { sig, idx, vocab, svg };
    });
  }, [parsed]);

  const handleGenerate = () => {
    const picked = generateRandomPatternSecret(genCount);
    onChange(picked.map((p) => p.sig).join('|'));
    setPngNotice(null);
  };

  const handlePngFile = async (file: File) => {
    setPngNotice(null);
    const meta = await extractSecretFromPngFile(file);
    if (!meta) {
      setPngNotice({
        ok: false,
        text: '未在该 PNG 图片中检测到凭证元数据（可能不是凭证卡，或已被聊天软件压缩抹除 tEXt 块，请改用底部角序列文本粘贴）',
      });
      return;
    }
    onChange(meta.secret);
    setPngNotice({
      ok: true,
      text: `已从凭证卡 PNG 自动解析私钥序列${meta.edition ? `（${meta.edition}）` : ''}`,
    });
    onPngLoaded?.(meta);
  };

  const handleCopy = async () => {
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(parsed.ok ? parsed.canonical : value.trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-3">
      {/* 拖入凭证卡 PNG 区域 */}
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
        className={`flex flex-col sm:flex-row items-center justify-between gap-3 rounded-xl border-2 border-dashed px-4 py-3.5 transition-colors ${
          dragOver
            ? 'border-brand bg-brand-soft'
            : 'border-border bg-surface-soft/60 hover:border-brand-border'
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
        <div className="flex items-center gap-3 text-sm">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <FileImage className="h-4.5 w-4.5" />
          </span>
          <div>
            <div className="font-medium text-ink">拖入凭证卡 PNG 自动解析</div>
            <div className="text-xs text-ink-muted">读取本地 PNG 内嵌的 tEXt 块，私钥不会离开当前会话</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink hover:border-brand-border hover:text-brand transition-colors"
        >
          <Upload className="h-3.5 w-3.5" /> 选择凭证卡 PNG
        </button>
      </div>

      {pngNotice && (
        <div
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
            pngNotice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
          }`}
        >
          {pngNotice.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{pngNotice.text}</span>
        </div>
      )}

      {/* 工具栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {allowGenerate && (
            <div className="inline-flex items-center gap-1.5">
              <select
                aria-label="随机图案数量"
                value={genCount}
                onChange={(e) => setGenCount(Number(e.target.value))}
                className="rounded-lg border border-border bg-surface-elevated px-2 py-1.5 text-xs text-ink"
              >
                {[8, 9, 10, 11, 12].map((n) => (
                  <option key={n} value={n}>
                    {n} 枚图案
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleGenerate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover transition-colors"
              >
                <Dices className="h-3.5 w-3.5" /> 随机生成私钥
              </button>
            </div>
          )}

          {allowDraw && (
            <button
              type="button"
              onClick={() => setDrawOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink hover:border-brand-border hover:text-brand transition-colors"
            >
              <PenTool className="h-3.5 w-3.5" /> 手绘追加
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!value.trim()}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink-muted hover:text-ink disabled:opacity-40"
          >
            <Copy className="h-3.5 w-3.5" /> {copied ? '已复制' : '复制规范串'}
          </button>
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setPngNotice(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink-muted hover:text-rose-500"
            >
              <Trash2 className="h-3.5 w-3.5" /> 清空
            </button>
          )}
        </div>
      </div>

      {/* 角序列输入框 */}
      <textarea
        rows={3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-xl border border-border bg-surface-elevated px-3.5 py-2.5 font-mono text-sm text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none"
      />

      {/* 实时复杂度校验反馈 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        {value.trim() ? (
          parsed.ok ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              复杂度校验通过：{parsed.patterns.length} 枚合法图案（去重 {new Set(parsed.patterns).size} 枚）
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-4 w-4" />
              {parsed.error}
            </span>
          )
        ) : (
          <span className="text-ink-muted">
            复杂度底线：长度 {MIN_SECRET_PATTERNS}–{MAX_SECRET_PATTERNS} 枚，去重 ≥ {MIN_DISTINCT_PATTERNS} 枚，仅含合法无重叠边角序列 (q/w/e/a/d)
          </span>
        )}
      </div>

      {/* 私钥图案可视化预览条 */}
      {previewGlyphs.length > 0 && (
        <div
          className="sigil-slate-bg rounded-xl border border-white/10 p-3"
          style={{
            ['--hex-pat-tail' as string]: '#60d9fa',
            ['--hex-pat-head' as string]: '#eb80f5',
            ['--hex-pat-dot' as string]: 'rgba(226, 236, 255, 0.72)',
            ['--hex-pat-start' as string]: '#38bdf8',
            ['--hex-pat-glow-opacity' as string]: '0.32',
          }}
        >
          <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>私钥图案可视化预览（{previewGlyphs.length} 枚，请勿截图发群）</span>
            <span className="font-mono">已剥离起始朝向并规范化</span>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 gap-2">
            {previewGlyphs.map((g) => (
              <div
                key={`${g.idx}-${g.sig}`}
                title={g.vocab ? `${g.vocab.nameZh} (${g.sig})` : g.sig}
                className="flex flex-col items-center justify-between rounded-lg bg-white/[0.04] p-2"
              >
                <div
                  className="flex h-11 w-full items-center justify-center [&>svg]:max-h-full [&>svg]:max-w-full [&>svg]:h-auto [&>svg]:w-auto"
                  dangerouslySetInnerHTML={{ __html: g.svg }}
                />
                <span className="mt-1 w-full truncate text-center font-mono text-[10px] text-slate-300">
                  {g.sig}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <HandDrawPatternModal
        open={drawOpen}
        onClose={() => setDrawOpen(false)}
        onAddPattern={(sig) => {
          const cur = value.trim();
          onChange(cur ? `${cur}|${sig}` : sig);
        }}
      />
    </div>
  );
}
