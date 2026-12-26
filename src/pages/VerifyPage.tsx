import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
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
  const [token, setToken] = useState('');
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
      setError(e instanceof Error ? e.message : '凭证核验失败');
      setResetSignal((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyReceipt = async () => {
    if (!result) return;
    const lines = [
      `【${config?.rules.edition || 'Hexathon #1'} 领奖凭证核验回执】`,
      `参赛成员：${result.identity.nickname}（${ROLE_LABELS[result.identity.role]}）`,
      `公开印记：${result.identity.public_sigil_32.slice(0, 16)}…`,
      result.entry ? `参赛作品：#${result.entry.id}《${result.entry.title}》` : '参赛作品：无投稿记录',
      result.rank
        ? `最终排名：第 ${result.rank} 名 / 共 ${result.total_ranked} 篇（加权得分 ${result.score_breakdown?.final_score?.toFixed(2)}）`
        : `当前阶段：${PHASE_LABELS[result.phase]}（尚未揭榜或暂无排名）`,
      `累计评议数：${result.reviews_given} 篇`,
    ];
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopiedReceipt(true);
    setTimeout(() => setCopiedReceipt(false), 1800);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12 space-y-8">
      <div className="space-y-2">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-brand-border bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
          <Award className="h-3.5 w-3.5" /> 赛后自助领奖与身份核验
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
          图案凭证核验（/verify）
        </h1>
        <p className="text-sm text-ink-muted">
          拖入你的防丢凭证卡 PNG 或粘贴私钥角序列，即时核验对应的参赛身份、作品归属与最终排名，用于领取 QQ 群头衔与赛事奖励。
        </p>
      </div>

      <section className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-7 space-y-5">
        <SecretInputBox
          value={inputSecret}
          onChange={setInputSecret}
          allowGenerate={false}
          allowDraw={false}
          placeholder="直接拖入凭证卡 PNG，或粘贴私钥角序列（如 qaq|waaw|...）"
          onPngLoaded={(meta) => {
            if (!config?.turnstile_site_key) {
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
            className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-45"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            验证图案凭证
          </button>
        </div>
      </section>

      {result && (
        <section className="rounded-2xl border border-emerald-500/35 bg-surface-elevated p-6 sm:p-7 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </span>
              <div>
                <h2 className="text-lg font-bold text-ink">凭证核验通过</h2>
                <p className="text-xs text-ink-muted">
                  绑定成员：<strong className="text-ink">{result.identity.nickname}</strong> · 角色：
                  <strong className="text-brand">{ROLE_LABELS[result.identity.role]}</strong> · 累计评议{' '}
                  {result.reviews_given} 篇
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCopyReceipt}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-soft px-3.5 py-2 text-xs font-semibold text-ink hover:border-brand-border hover:text-brand"
            >
              <Copy className="h-3.5 w-3.5" /> {copiedReceipt ? '已复制核验回执' : '复制领奖核验回执'}
            </button>
          </div>

          <SigilMatrix sigilHex={result.identity.public_sigil_32} />

          {result.entry ? (
            <div className="rounded-xl border border-border bg-surface-soft/60 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs text-ink-muted">对应参赛作品</div>
                  <Link
                    to={`/entries/${result.entry.id}`}
                    className="mt-0.5 inline-flex items-center gap-1.5 text-lg font-bold text-brand hover:underline"
                  >
                    {result.entry.title} <ExternalLink className="h-4 w-4" />
                  </Link>
                </div>
                <span className="rounded-full border border-border bg-surface-elevated px-3 py-1 text-xs font-medium text-ink-muted">
                  审核状态：{REVIEW_STATUS_LABELS[result.entry.review_status]}
                </span>
              </div>

              {result.phase === 'ARCHIVED' && result.score_breakdown ? (
                <div className="grid gap-3 sm:grid-cols-3 tabular-nums">
                  <div className="rounded-xl border border-amber-400/35 bg-amber-400/10 p-3.5">
                    <div className="text-xs text-amber-800 dark:text-amber-200 flex items-center gap-1">
                      <Trophy className="h-3.5 w-3.5" /> 最终名次
                    </div>
                    <div className="mt-1 text-2xl font-extrabold text-ink">
                      {result.rank ? `第 ${result.rank} 名` : '未入榜'}
                      {result.rank && (
                        <span className="text-xs font-normal text-ink-muted"> / {result.total_ranked}</span>
                      )}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-surface-elevated p-3.5">
                    <div className="text-xs text-ink-muted">加权总分</div>
                    <div className="mt-1 text-2xl font-extrabold text-brand">
                      {result.score_breakdown.final_score?.toFixed(2) ?? '—'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-surface-elevated p-3.5">
                    <div className="text-xs text-ink-muted">有效评议数</div>
                    <div className="mt-1 text-2xl font-extrabold text-ink">
                      {result.score_breakdown.valid_review_count}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-ink-muted">
                  当前赛事处于<strong>{PHASE_LABELS[result.phase]}</strong>，最终排名与得分明细将在归档期揭晓。
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-surface-soft/50 p-4 text-sm text-ink-muted">
              该凭证已绑定社区群友身份，当前名下暂无参赛投稿记录（可凭评议参与记录核验社区互动奖励）。
            </div>
          )}
        </section>
      )}
    </div>
  );
}
