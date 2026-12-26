import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  EyeOff,
  Loader2,
  MessageSquare,
  Send,
  Star,
  Trophy,
  Unlock,
} from 'lucide-react';
import {
  PHASE_LABELS,
  REVIEW_STATUS_LABELS,
  ROLE_LABELS,
  type ContestPhase,
  type PublicEntryDetail,
  type UserRole,
} from '../shared/types';
import { fetchEntryDetail, submitEntryScore } from '../lib/api';
import { useSession } from '../lib/session';
import { SigilMatrix } from '../components/SigilMatrix';
import { HexMarkdownPreview } from '../components/HexMarkdownPreview';
import { SecretInputBox } from '../components/SecretInputBox';
import { TurnstileWidget } from '../components/TurnstileWidget';

const ROLES_ORDER: readonly UserRole[] = ['judge', 'contestant', 'member'];

export function EntryDetailPage() {
  const { id } = useParams();
  const entryId = Number(id);
  const { config, secret, identity, unlock, setReviewsGiven } = useSession();

  const [phase, setPhase] = useState<ContestPhase>(config?.phase ?? 'PREP');
  const [entry, setEntry] = useState<PublicEntryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // 内联解锁（未解锁时在作品页直接拖图或贴私钥评分）
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [inlineSecret, setInlineSecret] = useState('');
  const [unlockErr, setUnlockErr] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);

  // 评分表单
  const [designScore, setDesignScore] = useState(8);
  const [docScore, setDocScore] = useState(8);
  const [comment, setComment] = useState('');
  const [scoreToken, setScoreToken] = useState('');
  const [scoreReset, setScoreReset] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [scoreMsg, setScoreMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => {
    if (!Number.isInteger(entryId) || entryId <= 0) {
      setError('无效的作品 ID');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetchEntryDetail(entryId, secret || undefined);
      setPhase(res.phase);
      setEntry(res.entry);
      if (res.entry.my_score) {
        setDesignScore(res.entry.my_score.design_score);
        setDocScore(res.entry.my_score.doc_score);
        setComment(res.entry.my_score.comment);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载作品详情失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId, secret]);

  const handleInlineUnlock = async (overrideSecret?: string) => {
    setUnlockErr('');
    setUnlockBusy(true);
    try {
      await unlock(overrideSecret ?? inlineSecret);
      setUnlockOpen(false);
      setInlineSecret('');
    } catch (e) {
      setUnlockErr(e instanceof Error ? e.message : '解锁失败');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleSubmitScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secret || !entry) return;
    setScoreMsg(null);
    setSubmitting(true);
    try {
      const res = await submitEntryScore(entry.id, {
        secret,
        design_score: designScore,
        doc_score: docScore,
        comment,
        turnstile_token: scoreToken || undefined,
      });
      setEntry((prev) =>
        prev
          ? {
              ...prev,
              review_count: res.review_count,
              my_score: res.my_score,
            }
          : prev,
      );
      setReviewsGiven(res.my_reviews_given);
      setScoreReset((n) => n + 1);
      setScoreMsg({
        ok: true,
        text: `评议已保存！（当前累计已评议 ${res.my_reviews_given} 篇作品，截评前可随时修改）`,
      });
    } catch (err) {
      setScoreMsg({
        ok: false,
        text: err instanceof Error ? err.message : '提交评分失败',
      });
      setScoreReset((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-20 flex items-center justify-center gap-2 text-ink-muted">
        <Loader2 className="h-5 w-5 animate-spin text-brand" />
        <span className="text-sm">正在加载作品详情…</span>
      </div>
    );
  }

  if (error || !entry) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 space-y-4">
        <Link to="/entries" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-brand">
          <ArrowLeft className="h-4 w-4" /> 返回作品广场
        </Link>
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-700 dark:text-rose-300">
          {error || '作品不存在'}
        </div>
      </div>
    );
  }

  const breakdown = entry.score_breakdown;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10 space-y-8">
      <div className="flex items-center justify-between gap-2">
        <Link to="/entries" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-brand">
          <ArrowLeft className="h-4 w-4" /> 返回作品广场
        </Link>
        <span className="text-xs text-ink-muted">当前阶段：{PHASE_LABELS[phase]}</span>
      </div>

      {/* 顶部作品元信息 + 8×4 公开图案阵 */}
      <header className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-7 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {phase === 'ARCHIVED' && breakdown && breakdown.rank > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/20 px-3 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-200 tabular-nums">
                  <Trophy className="h-3.5 w-3.5" /> 第 {breakdown.rank} 名 · {breakdown.final_score?.toFixed(2)} 分
                </span>
              )}
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
                  entry.env_manifest.is_vanilla
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                }`}
              >
                {entry.env_manifest.is_vanilla
                  ? '纯原版 Hex Casting'
                  : `含 ${entry.env_manifest.addons.length} 个附属`}
              </span>
              <span className="rounded-full border border-border bg-surface-soft px-2.5 py-0.5 text-xs text-ink-muted">
                {REVIEW_STATUS_LABELS[entry.review_status]}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
              {entry.title}
            </h1>

            {entry.summary && (
              <p className="text-sm text-ink-muted leading-relaxed">{entry.summary}</p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted pt-1">
              <span>
                作者：<strong className="text-ink">{entry.author_nickname}</strong>（{ROLE_LABELS[entry.author_role]}）
              </span>
              <span>更新于 {new Date(entry.updated_at).toLocaleString('zh-CN')}</span>
              {(phase === 'VOTING' || phase === 'ARCHIVED') && (
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="h-3.5 w-3.5" /> 已获 {entry.review_count} 份评议
                </span>
              )}
            </div>
          </div>

          {entry.is_author && phase === 'SUBMISSION' && (
            <Link
              to="/submit"
              className="rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
            >
              编辑我的作品
            </Link>
          )}
        </div>

        {/* 8×4 公开图案阵 */}
        <SigilMatrix sigilHex={entry.public_sigil_32} />

        {/* 运行环境清单 */}
        <div className="rounded-xl border border-border bg-surface-soft/50 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs">
            <span className="font-semibold text-ink">运行环境：</span>
            <span className="text-ink-muted">
              Minecraft <strong className="text-ink">{entry.env_manifest.mc_version}</strong>
            </span>
            <span className="text-ink-muted">
              加载器 <strong className="text-ink">{entry.env_manifest.loader}</strong>
            </span>
            <span className="text-ink-muted">
              Hex Casting <strong className="text-ink">{entry.env_manifest.hex_version || '0.11.4'}</strong>
            </span>
          </div>

          {!entry.env_manifest.is_vanilla && entry.env_manifest.addons.length > 0 && (
            <div className="overflow-x-auto pt-1">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-border text-ink-muted">
                    <th className="py-1.5 pr-4 font-semibold">附属名称</th>
                    <th className="py-1.5 pr-4 font-semibold">版本</th>
                    <th className="py-1.5 pr-4 font-semibold">发布日期</th>
                    <th className="py-1.5 font-semibold">发布页链接</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {entry.env_manifest.addons.map((a, idx) => (
                    <tr key={idx}>
                      <td className="py-1.5 pr-4 font-medium text-ink">{a.name}</td>
                      <td className="py-1.5 pr-4 font-mono text-ink-muted">{a.version}</td>
                      <td className="py-1.5 pr-4 text-ink-muted">{a.release_date || '—'}</td>
                      <td className="py-1.5">
                        <a
                          href={a.release_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-brand hover:underline"
                        >
                          查看发布页 <ExternalLink className="h-3 w-3" />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </header>

      {/* 正文文档区 */}
      <article className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-8">
        {entry.body_hidden || entry.doc_markdown === null ? (
          <div className="py-12 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
              <EyeOff className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-bold text-ink">投稿期正文暂未公开（防抄袭保护）</h2>
            <p className="mx-auto max-w-md text-sm text-ink-muted">
              当前处于{PHASE_LABELS[phase]}，作品正文将在截稿进入评议期后统一公开。若您是本作品作者，可解锁私钥凭证预览自己的正文。
            </p>
            {!identity && (
              <button
                type="button"
                onClick={() => setUnlockOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-brand-border bg-brand-soft px-4 py-2 text-xs font-semibold text-brand"
              >
                <Unlock className="h-3.5 w-3.5" /> 解锁作者凭证预览
              </button>
            )}
          </div>
        ) : (
          <HexMarkdownPreview markdown={entry.doc_markdown} />
        )}
      </article>

      {/* 评议期：双维度盲评打分 */}
      {phase === 'VOTING' && entry.review_status === 'approved' && (
        <section className="rounded-2xl border border-brand-border bg-surface-elevated p-5 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-ink flex items-center gap-2">
                <Star className="h-5 w-5 text-brand" /> 盲评双维度打分
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                允许选手给自己的作品打分 · 截评前可随时覆盖修改 · 实时得分在归档期揭榜
              </p>
            </div>
            {entry.my_score && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                你已评分（设计 {entry.my_score.design_score} / 文档 {entry.my_score.doc_score}）
              </span>
            )}
          </div>

          {!identity ? (
            <div className="space-y-4 rounded-xl border border-border bg-surface-soft/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-ink-muted">
                  请先拖入你的凭证卡 PNG 或输入私钥角序列以验证身份并打分（尚未绑定请先前往{' '}
                  <Link to="/submit" className="text-brand font-medium hover:underline">绑定页</Link>）。
                </p>
                <button
                  type="button"
                  onClick={() => setUnlockOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  <Unlock className="h-3.5 w-3.5" /> {unlockOpen ? '收起' : '解锁凭证开始评分'}
                </button>
              </div>

              {unlockOpen && (
                <div className="space-y-3 pt-2 border-t border-border">
                  <SecretInputBox
                    value={inlineSecret}
                    onChange={setInlineSecret}
                    allowGenerate={false}
                    allowDraw={false}
                    onPngLoaded={(meta) => void handleInlineUnlock(meta.secret)}
                  />
                  {unlockErr && <p className="text-xs text-rose-500">{unlockErr}</p>}
                  <button
                    type="button"
                    disabled={unlockBusy || !inlineSecret.trim()}
                    onClick={() => void handleInlineUnlock()}
                    className="rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
                  >
                    {unlockBusy ? '验证中…' : '验证私钥'}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmitScore} className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="rounded-xl border border-border bg-surface-soft/50 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="design-score" className="text-sm font-bold text-ink">
                      法术设计分（美观 / 创新 / 完成度）
                    </label>
                    <span className="text-xl font-extrabold text-brand tabular-nums">
                      {designScore} <span className="text-xs font-normal text-ink-muted">/ 10</span>
                    </span>
                  </div>
                  <input
                    id="design-score"
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={designScore}
                    onChange={(e) => setDesignScore(Number(e.target.value))}
                    className="w-full accent-brand"
                  />
                  <div className="flex justify-between text-[11px] text-ink-faint tabular-nums">
                    <span>1 较弱</span>
                    <span>5 合格</span>
                    <span>8 优秀</span>
                    <span>10 惊艳</span>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-surface-soft/50 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="doc-score" className="text-sm font-bold text-ink">
                      文档可读性分（通俗易懂性）
                    </label>
                    <span className="text-xl font-extrabold text-brand tabular-nums">
                      {docScore} <span className="text-xs font-normal text-ink-muted">/ 10</span>
                    </span>
                  </div>
                  <input
                    id="doc-score"
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={docScore}
                    onChange={(e) => setDocScore(Number(e.target.value))}
                    className="w-full accent-brand"
                  />
                  <div className="flex justify-between text-[11px] text-ink-faint tabular-nums">
                    <span>1 晦涩</span>
                    <span>5 清晰</span>
                    <span>8 流畅</span>
                    <span>10 典范</span>
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="score-comment" className="block text-xs font-semibold text-ink-muted mb-1.5">
                  选填短评（最多 500 字，归档期公开展示）
                </label>
                <textarea
                  id="score-comment"
                  rows={3}
                  maxLength={500}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="说说这个法术最打动你的亮点，或对文档的建议…"
                  className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:outline-none"
                />
              </div>

              {scoreMsg && (
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                    scoreMsg.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {scoreMsg.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{scoreMsg.text}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-4">
                <TurnstileWidget
                  siteKey={config?.turnstile_site_key || ''}
                  onToken={setScoreToken}
                  resetSignal={scoreReset}
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {entry.my_score ? '覆盖更新我的评议' : '提交评议'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* 归档期：分组截尾加权得分明细 + 评语列表 */}
      {phase === 'ARCHIVED' && breakdown && (
        <section className="space-y-6">
          <div className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-ink">最终成绩与三组加权明细</h2>
                <p className="text-xs text-ink-muted">
                  有效票数 {breakdown.valid_review_count} / 总票数 {breakdown.raw_review_count}（单组 ≥ 5 票自动截尾去极值）
                </p>
              </div>
              {breakdown.final_score !== null && (
                <div className="text-right tabular-nums">
                  <div className="text-xs text-ink-muted">加权总分</div>
                  <div className="text-3xl font-extrabold text-brand">{breakdown.final_score.toFixed(2)}</div>
                </div>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-border text-xs text-ink-muted">
                    <th className="py-2 pr-4 font-semibold">角色组</th>
                    <th className="py-2 pr-4 font-semibold">有效票数</th>
                    <th className="py-2 pr-4 font-semibold">法术设计均分</th>
                    <th className="py-2 pr-4 font-semibold">文档可读性均分</th>
                    <th className="py-2 font-semibold">组内综合均分</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {ROLES_ORDER.map((r) => {
                    const g = breakdown.groups[r];
                    return (
                      <tr key={r}>
                        <td className="py-2.5 pr-4 font-semibold text-ink">
                          {ROLE_LABELS[r]}
                          {g.trimmed && (
                            <span className="ml-1.5 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                              已截尾
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-ink-muted">{g.count}</td>
                        <td className="py-2.5 pr-4 text-ink">{g.design_avg?.toFixed(2) ?? '—'}</td>
                        <td className="py-2.5 pr-4 text-ink">{g.doc_avg?.toFixed(2) ?? '—'}</td>
                        <td className="py-2.5 font-bold text-brand">{g.combined_avg?.toFixed(2) ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {entry.scores && entry.scores.length > 0 && (
            <div className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-7 space-y-4">
              <h3 className="text-base font-bold text-ink">评议明细与短评（{entry.scores.length} 条）</h3>
              <div className="space-y-3">
                {entry.scores.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl border border-border bg-surface-soft/50 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-ink">{s.voter_nickname}</span>
                        <span className="rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-ink-muted">
                          {ROLE_LABELS[s.voter_role]}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-semibold tabular-nums text-ink">
                        <span>设计 {s.design_score}</span>
                        <span>文档 {s.doc_score}</span>
                      </div>
                    </div>
                    {s.comment && (
                      <p className="text-sm text-ink-muted leading-relaxed whitespace-pre-wrap">
                        {s.comment}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
