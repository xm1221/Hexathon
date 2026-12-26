import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import {
  PHASE_LABELS,
  REVIEW_STATUS_LABELS,
  ROLE_LABELS,
  type VerifyResponse,
} from '../shared/types';
import { parsePatternSecretInput } from '../shared/patternAuth';
import { verifyCredential } from '../lib/api';
import { useSession } from '../lib/session';
import { SecretInputBox } from '../components/SecretInputBox';
import { SigilMatrix } from '../components/SigilMatrix';
import { TurnstileWidget } from '../components/TurnstileWidget';

export function VerifyPage() {
  const { config, secret: sessionSecret } = useSession();
  const [inputSecret, setInputSecret] = useState(sessionSecret || '');
  const userTouchedRef = useRef(Boolean(sessionSecret));
  const [token, setToken] = useState('');

  useEffect(() => {
    if (sessionSecret && !userTouchedRef.current) {
      userTouchedRef.current = true;
      setInputSecret(sessionSecret);
    }
  }, [sessionSecret]);

  const handleSecretChange = (next: string) => {
    userTouchedRef.current = true;
    setInputSecret(next);
  };
  const [resetSignal, setResetSignal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<VerifyResponse | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  const runVerify = async (overrideSecret?: string) => {
    setError('');
    setResult(null);
    const target = overrideSecret ?? inputSecret;
    const parsed = parsePatternSecretInput(target);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    try {
      const res = await verifyCredential({
        secret: parsed.canonical,
        turnstile_token: token || undefined,
      });
      setResult(res);
      setResetSignal((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '核验失败');
      setResetSignal((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyReceipt = async () => {
    if (!result) return;
    const lines = [
      `【${config?.rules.edition || 'Hexathon #1'} 领奖核验】`,
      `成员：${result.identity.nickname}（${ROLE_LABELS[result.identity.role]}）`,
      `公开印记：${result.identity.public_sigil_32.slice(0, 16)}…`,
      result.entry ? `作品：#${result.entry.id}《${result.entry.title}》` : '作品：无',
      result.rank
        ? `排名：#${result.rank} / ${result.total_ranked}（${result.score_breakdown?.final_score?.toFixed(2)} 分）`
        : `阶段：${PHASE_LABELS[result.phase]}`,
    ];
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopiedReceipt(true);
    setTimeout(() => setCopiedReceipt(false), 1800);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">领奖核验</h1>
        <p className="mt-1 text-sm text-ink-muted">
          拖入凭证卡 PNG 或绘制/粘贴图案密钥，核验参赛作品与排名以领取群头衔和奖励。
        </p>
      </div>

      <section className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-6 space-y-5">
        <SecretInputBox
          value={inputSecret}
          onChange={handleSecretChange}
          defaultMode="png"
          allowGenerate={false}
          onPngLoaded={(meta) => {
            if (!config?.turnstile_site_key || token) {
              void runVerify(meta.secret);
            }
          }}
        />

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4">
          <TurnstileWidget
            siteKey={config?.turnstile_site_key || ''}
            onToken={setToken}
            resetSignal={resetSignal}
          />
          <button
            type="button"
            disabled={busy || !inputSecret.trim()}
            onClick={() => void runVerify()}
            className="ml-auto inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-45"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            开始核验
          </button>
        </div>
      </section>

      {result && (
        <section className="rounded-2xl border border-emerald-500/35 bg-surface-elevated p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-6 w-6 text-emerald-500 shrink-0" />
              <div>
                <div className="text-base font-bold text-ink">{result.identity.nickname}</div>
                <div className="text-xs text-ink-muted">
                  {ROLE_LABELS[result.identity.role]} · 已评议 {result.reviews_given} 篇
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCopyReceipt}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-soft px-3.5 py-2 text-xs font-semibold text-ink hover:border-brand-border hover:text-brand"
            >
              <Copy className="h-3.5 w-3.5" /> {copiedReceipt ? '已复制' : '复制核验回执'}
            </button>
          </div>

          <SigilMatrix sigilHex={result.identity.public_sigil_32} />

          {result.entry ? (
            <div className="rounded-xl border border-border bg-surface-soft/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  to={`/entries/${result.entry.id}`}
                  className="inline-flex items-center gap-1.5 text-base font-bold text-brand hover:underline"
                >
                  {result.entry.title} <ExternalLink className="h-4 w-4" />
                </Link>
                <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-xs text-ink-muted">
                  {REVIEW_STATUS_LABELS[result.entry.review_status]}
                </span>
              </div>

              {result.phase === 'ARCHIVED' && result.score_breakdown ? (
                <div className="grid gap-3 sm:grid-cols-3 tabular-nums">
                  <div className="rounded-xl border border-amber-400/35 bg-amber-400/10 p-3">
                    <div className="text-xs text-amber-800 dark:text-amber-200 flex items-center gap-1">
                      <Trophy className="h-3.5 w-3.5" /> 最终名次
                    </div>
                    <div className="mt-1 text-xl font-extrabold text-ink">
                      {result.rank ? `#${result.rank} / ${result.total_ranked}` : '未入榜'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-surface-elevated p-3">
                    <div className="text-xs text-ink-muted">加权总分</div>
                    <div className="mt-1 text-xl font-extrabold text-brand">
                      {result.score_breakdown.final_score?.toFixed(2) ?? '—'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-surface-elevated p-3">
                    <div className="text-xs text-ink-muted">有效评议</div>
                    <div className="mt-1 text-xl font-extrabold text-ink">
                      {result.score_breakdown.valid_review_count}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-ink-muted">归档揭榜后显示最终排名与得分。</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-ink-muted">该身份暂无投稿记录。</p>
          )}
        </section>
      )}
    </div>
  );
}
