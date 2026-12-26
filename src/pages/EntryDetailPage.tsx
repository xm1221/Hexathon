import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  EyeOff,
  FileCode2,
  KeyRound,
  Loader2,
  MessageSquare,
  Send,
  Star,
  Trophy,
  Unlock,
} from 'lucide-react';
import {
  REVIEW_STATUS_LABELS,
  ROLE_LABELS,
  type ContestPhase,
  type PublicEntryDetail,
  type UserRole,
} from '../shared/types';
import { parsePatternSecretInput } from '../shared/patternAuth';
import {
  fetchEntryDetail,
  pollBindStatus,
  requestBindCode,
  submitEntryScore,
} from '../lib/api';
import { generateCredentialCardPng } from '../lib/credentialCard';
import { useSession } from '../lib/session';
import { SigilMatrix } from '../components/SigilMatrix';
import { HexMarkdownPreview } from '../components/HexMarkdownPreview';
import { SecretInputBox } from '../components/SecretInputBox';
import { TurnstileWidget } from '../components/TurnstileWidget';

const ROLES_ORDER: readonly UserRole[] = ['judge', 'contestant', 'member'];

function formatMmSs(expiresAtIso: string): string {
  const sec = Math.max(0, Math.floor((new Date(expiresAtIso).getTime() - Date.now()) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function EntryDetailPage() {
  const { id } = useParams();
  const entryId = Number(id);
  const {
    config,
    secret,
    sessionToken,
    identity,
    unlock,
    setBoundSession,
    setMyEntry,
    setReviewsGiven,
  } = useSession();

  const [phase, setPhase] = useState<ContestPhase>(config?.phase ?? 'PREP');
  const [entry, setEntry] = useState<PublicEntryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [unlockOpen, setUnlockOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'bind'>('login');
  const [inlineSecret, setInlineSecret] = useState('');
  const [unlockErr, setUnlockErr] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [loginToken, setLoginToken] = useState('');
  const [loginReset, setLoginReset] = useState(0);
  const [bindToken, setBindToken] = useState('');
  const [bindReset, setBindReset] = useState(0);
  const [pendingBind, setPendingBind] = useState<{
    code: string;
    poll_token: string;
    bind_command: string;
    expires_at: string;
    secret: string;
  } | null>(null);
  const prevSecretRef = useRef(secret);
  const [, setBindTick] = useState(0);
  const [cardSaved, setCardSaved] = useState(false);
  const [cardBusy, setCardBusy] = useState(false);
  const [justBoundNotice, setJustBoundNotice] = useState(false);

  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedSpell, setCopiedSpell] = useState(false);
  const [showRawSpell, setShowRawSpell] = useState(false);

  const [designScore, setDesignScore] = useState(8);
  const [docScore, setDocScore] = useState(8);
  const [comment, setComment] = useState('');
  const [scoreToken, setScoreToken] = useState('');
  const [scoreReset, setScoreReset] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [scoreMsg, setScoreMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const siteKey = config?.turnstile_site_key || '';

  useEffect(() => {
    if (!identity) {
      setCardSaved(false);
      return;
    }
    try {
      setCardSaved(localStorage.getItem(`hexathon-card-saved-${identity.public_sigil_32}`) === '1');
    } catch {
      setCardSaved(false);
    }
  }, [identity]);

  const load = async () => {
    if (!Number.isInteger(entryId) || entryId <= 0) {
      setError('无效的作品 ID');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetchEntryDetail(
        entryId,
        sessionToken || secret ? { sessionToken, secret } : undefined,
      );
      setPhase(res.phase);
      setEntry(res.entry);
      if (res.entry.my_score) {
        setDesignScore(res.entry.my_score.design_score);
        setDocScore(res.entry.my_score.doc_score);
        setComment(res.entry.my_score.comment);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId, secret, sessionToken]);

  useEffect(() => {
    if (prevSecretRef.current && !secret) {
      setPendingBind(null);
      setJustBoundNotice(false);
      setUnlockErr('');
    }
    prevSecretRef.current = secret;
  }, [secret]);

  useEffect(() => {
    if (!pendingBind) return;
    let alive = true;
    const countdownTimer = setInterval(() => setBindTick((t) => t + 1), 1000);
    const poll = async () => {
      try {
        const res = await pollBindStatus(pendingBind.code, pendingBind.poll_token);
        if (!alive) return;
        if (res.status === 'completed' && res.identity) {
          setBoundSession(pendingBind.secret, res.identity, res.session_token);
          if (res.entry !== undefined) setMyEntry(res.entry);
          if (res.reviews_given !== undefined) setReviewsGiven(res.reviews_given);
          setPendingBind(null);
          setUnlockOpen(false);
          setJustBoundNotice(true);
        } else if (res.status === 'expired') {
          setPendingBind(null);
          setUnlockErr('绑定码已过期，请重新获取。');
        }
      } catch {
        // ignore transient error
      }
    };
    const timer = setInterval(poll, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
      clearInterval(countdownTimer);
    };
  }, [pendingBind, setBoundSession, setMyEntry, setReviewsGiven]);

  const handleRequestVoteBind = async (targetSecret: string) => {
    setUnlockErr('');
    setUnlockBusy(true);
    try {
      const res = await requestBindCode({
        secret: targetSecret,
        turnstile_token: bindToken || undefined,
      });
      setBindReset((n) => n + 1);
      if (res.already_bound) {
        setBoundSession(targetSecret, res.identity, res.session_token);
        if (res.entry !== undefined) setMyEntry(res.entry);
        if (res.reviews_given !== undefined) setReviewsGiven(res.reviews_given);
        setPendingBind(null);
        setUnlockOpen(false);
        setInlineSecret('');
      } else {
        setPendingBind({
          code: res.code,
          poll_token: res.poll_token,
          bind_command: res.bind_command,
          expires_at: res.expires_at,
          secret: targetSecret,
        });
      }
    } catch (e) {
      setUnlockErr(e instanceof Error ? e.message : '获取绑定码失败');
      setBindReset((n) => n + 1);
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleInlineUnlock = async (overrideSecret?: string) => {
    setUnlockErr('');
    setUnlockBusy(true);
    try {
      await unlock(overrideSecret ?? inlineSecret, loginToken || undefined);
      setUnlockOpen(false);
      setInlineSecret('');
      setLoginReset((n) => n + 1);
    } catch (e) {
      setUnlockErr(e instanceof Error ? e.message : '登录失败');
      setLoginReset((n) => n + 1);
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleDownloadCard = async () => {
    if (!identity || !secret) return;
    const p = parsePatternSecretInput(secret);
    if (!p.ok) return;
    setCardBusy(true);
    try {
      const blob = await generateCredentialCardPng({
        edition: config?.rules.edition || 'Hexathon #1',
        theme: config?.rules.theme || 'anything cool',
        nickname: identity.nickname,
        roleLabel: ROLE_LABELS[identity.role],
        canonicalSecret: p.canonical,
        patterns: p.patterns,
        publicSigil32: identity.public_sigil_32,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = identity.nickname.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '').slice(0, 24);
      a.download = `hexathon-card-${safeName || identity.public_sigil_32.slice(0, 8)}.png`;
      a.click();
      URL.revokeObjectURL(url);
      try {
        localStorage.setItem(`hexathon-card-saved-${identity.public_sigil_32}`, '1');
      } catch {
        // ignore
      }
      setCardSaved(true);
      setJustBoundNotice(false);
    } finally {
      setCardBusy(false);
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
        text: `已保存评议（累计已评 ${res.my_reviews_given} 篇）。`,
      });
    } catch (err) {
      setScoreMsg({
        ok: false,
        text: err instanceof Error ? err.message : '提交失败',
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
        <span className="text-sm">加载中…</span>
      </div>
    );
  }

  if (error || !entry) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 space-y-4">
        <Link to="/entries" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-brand">
          <ArrowLeft className="h-4 w-4" /> 返回广场
        </Link>
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-700 dark:text-rose-300">
          {error || '作品不存在'}
        </div>
      </div>
    );
  }

  const breakdown = entry.score_breakdown;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
      <Link to="/entries" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-brand">
        <ArrowLeft className="h-4 w-4" /> 返回广场
      </Link>

      {/* 顶部信息与公开印记 */}
      <header className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-7 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {phase === 'ARCHIVED' && breakdown && breakdown.rank > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/20 px-3 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-200 tabular-nums">
                  <Trophy className="h-3.5 w-3.5" /> #{breakdown.rank} · {breakdown.final_score?.toFixed(2)} 分
                </span>
              )}
              {entry.review_status !== 'approved' && (
                <span className="rounded-full border border-border bg-surface-soft px-2.5 py-0.5 text-xs text-ink-muted">
                  {REVIEW_STATUS_LABELS[entry.review_status]}
                </span>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
              {entry.title}
            </h1>

            {entry.summary && <p className="text-sm text-ink-muted">{entry.summary}</p>}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted pt-1">
              <span className="font-semibold text-ink">{entry.author_nickname}</span>
              {(phase === 'VOTING' || phase === 'ARCHIVED') && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <MessageSquare className="h-3.5 w-3.5" /> {entry.review_count} 评
                </span>
              )}
            </div>
          </div>

          {entry.is_author && phase === 'SUBMISSION' && (
            <Link
              to="/submit"
              className="rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
            >
              编辑作品
            </Link>
          )}
        </div>

        <SigilMatrix sigilHex={entry.public_sigil_32} />
      </header>

      {/* 正文 */}
      <article className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-8">
        {entry.body_hidden || entry.doc_markdown === null ? (
          <div className="py-10 space-y-5">
            <div className="text-center space-y-3">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand">
                <EyeOff className="h-5 w-5" />
              </div>
              <h2 className="text-base font-bold text-ink">截稿后公开正文</h2>
              {!identity && (
                <button
                  type="button"
                  onClick={() => setUnlockOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand-border bg-brand-soft px-4 py-2 text-xs font-semibold text-brand"
                >
                  <Unlock className="h-3.5 w-3.5" /> {unlockOpen ? '收起登录' : '作者登录预览'}
                </button>
              )}
            </div>

            {!identity && unlockOpen && (
              <div className="mx-auto max-w-2xl space-y-3 pt-4 border-t border-border">
                <SecretInputBox
                  value={inlineSecret}
                  onChange={setInlineSecret}
                  defaultMode="png"
                  allowGenerate={false}
                  onPngLoaded={(meta) => {
                    if (!siteKey || loginToken) void handleInlineUnlock(meta.secret);
                  }}
                />
                {unlockErr && <p className="text-xs text-rose-500">{unlockErr}</p>}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <TurnstileWidget
                    siteKey={siteKey}
                    onToken={setLoginToken}
                    resetSignal={loginReset}
                  />
                  <button
                    type="button"
                    disabled={unlockBusy || !inlineSecret.trim()}
                    onClick={() => void handleInlineUnlock()}
                    className="ml-auto rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
                  >
                    {unlockBusy ? '登录中…' : '登录预览'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <HexMarkdownPreview markdown={entry.doc_markdown} />
        )}
      </article>

      {/* 附带法术文件（.txt / .hexparse） */}
      {!entry.body_hidden && entry.spell_code && entry.spell_code.trim() && (
        <section className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileCode2 className="h-4.5 w-4.5 text-brand" />
              <h2 className="text-base font-bold text-ink">法术文件</h2>
              {entry.spell_filename && (
                <span className="rounded-md bg-brand-soft px-2 py-0.5 font-mono text-xs text-brand">
                  {entry.spell_filename}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowRawSpell((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-soft px-2.5 py-1.5 text-xs text-ink-muted hover:text-ink"
              >
                <Code2 className="h-3.5 w-3.5" /> {showRawSpell ? '图案视图' : '查看源码'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(entry.spell_code || '');
                  setCopiedSpell(true);
                  setTimeout(() => setCopiedSpell(false), 1600);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-soft px-2.5 py-1.5 text-xs font-medium text-ink hover:border-brand-border hover:text-brand"
              >
                <Copy className="h-3.5 w-3.5" /> {copiedSpell ? '已复制' : '复制 HexParse'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([entry.spell_code || ''], { type: 'text/plain;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = entry.spell_filename || `hexathon-${entry.id}.hexparse`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
              >
                <Download className="h-3.5 w-3.5" /> 下载法术文件
              </button>
            </div>
          </div>

          {showRawSpell ? (
            <pre className="max-h-[420px] overflow-auto rounded-xl bg-slate-board p-4 font-mono text-xs text-slate-100 leading-relaxed">
              {entry.spell_code}
            </pre>
          ) : (
            <HexMarkdownPreview markdown={`\`\`\`hex\n${entry.spell_code}\n\`\`\``} />
          )}
        </section>
      )}

      {/* 评议打分 */}
      {phase === 'VOTING' && entry.review_status === 'approved' && (
        <section className="rounded-2xl border border-brand-border bg-surface-elevated p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink flex items-center gap-2">
              <Star className="h-4.5 w-4.5 text-brand" /> 评议打分
            </h2>
            {entry.my_score && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                已评（设计 {entry.my_score.design_score} / 文档 {entry.my_score.doc_score}）
              </span>
            )}
          </div>

          {!identity ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-muted">
                <span>评议打分需绑定 QQ 号。</span>
                <button
                  type="button"
                  onClick={() => setUnlockOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  <Unlock className="h-3.5 w-3.5" /> {unlockOpen ? '收起' : '登录 / 绑定 QQ 号'}
                </button>
              </div>

              {unlockOpen && (
                <div className="space-y-3 pt-3 border-t border-border">
                  <div className="inline-flex rounded-xl border border-border bg-surface-soft p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('login');
                        setPendingBind(null);
                        setUnlockErr('');
                      }}
                      className={`rounded-lg px-3 py-1.5 font-semibold ${
                        authMode === 'login' ? 'bg-surface-elevated text-brand shadow-xs' : 'text-ink-muted'
                      }`}
                    >
                      已有凭证登录
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('bind');
                        setPendingBind(null);
                        setUnlockErr('');
                      }}
                      className={`rounded-lg px-3 py-1.5 font-semibold ${
                        authMode === 'bind' ? 'bg-surface-elevated text-brand shadow-xs' : 'text-ink-muted'
                      }`}
                    >
                      绑定 QQ 号参与评议
                    </button>
                  </div>

                  <SecretInputBox
                    key={authMode}
                    value={inlineSecret}
                    onChange={setInlineSecret}
                    defaultMode={authMode === 'login' ? 'png' : 'draw'}
                    allowGenerate={authMode === 'bind'}
                    onPngLoaded={(meta) => {
                      if (authMode === 'login' && (!siteKey || loginToken)) {
                        void handleInlineUnlock(meta.secret);
                      }
                    }}
                  />

                  {authMode === 'bind' && pendingBind && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-border bg-brand-soft/60 p-3.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> 在主群发送（剩余{' '}
                        <span className="font-mono tabular-nums">{formatMmSs(pendingBind.expires_at)}</span>）：
                      </span>
                      <div className="flex items-center gap-2">
                        <code className="rounded-lg border border-brand-border bg-surface-elevated px-3 py-1 font-mono text-sm font-bold text-brand">
                          {pendingBind.bind_command}
                        </code>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(pendingBind.bind_command);
                            setCopiedCmd(true);
                            setTimeout(() => setCopiedCmd(false), 1500);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-brand px-2.5 py-1 text-xs font-semibold text-white"
                        >
                          <Copy className="h-3 w-3" /> {copiedCmd ? '已复制' : '复制'}
                        </button>
                      </div>
                    </div>
                  )}

                  {unlockErr && <p className="text-xs text-rose-500">{unlockErr}</p>}

                  {authMode === 'login' ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <TurnstileWidget
                        siteKey={siteKey}
                        onToken={setLoginToken}
                        resetSignal={loginReset}
                      />
                      <button
                        type="button"
                        disabled={unlockBusy || !inlineSecret.trim()}
                        onClick={() => void handleInlineUnlock()}
                        className="ml-auto rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
                      >
                        {unlockBusy ? '登录中…' : '登录'}
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <TurnstileWidget
                        siteKey={siteKey}
                        onToken={setBindToken}
                        resetSignal={bindReset}
                      />
                      <button
                        type="button"
                        disabled={unlockBusy || !inlineSecret.trim()}
                        onClick={() => void handleRequestVoteBind(inlineSecret)}
                        className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
                      >
                        <KeyRound className="h-3.5 w-3.5" /> 获取绑定码
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : !identity.qq_bound ? (
            <div className="space-y-3 rounded-xl border border-brand-border bg-brand-soft/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-ink">
                  参与评议打分需先绑定 QQ 号。
                </p>
                {!pendingBind && (
                  <button
                    type="button"
                    disabled={unlockBusy}
                    onClick={() => void handleRequestVoteBind(secret)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-45"
                  >
                    {unlockBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                    绑定 QQ 号
                  </button>
                )}
              </div>
              {!pendingBind && (
                <TurnstileWidget
                  siteKey={siteKey}
                  onToken={setBindToken}
                  resetSignal={bindReset}
                />
              )}
              {pendingBind && (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-brand-border/50">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> 在主群发送下方指令（剩余{' '}
                    <span className="font-mono tabular-nums">{formatMmSs(pendingBind.expires_at)}</span>），完成后自动解锁：
                  </span>
                  <div className="flex items-center gap-2">
                    <code className="rounded-lg border border-brand-border bg-surface-elevated px-3 py-1 font-mono text-sm font-bold text-brand">
                      {pendingBind.bind_command}
                    </code>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(pendingBind.bind_command);
                        setCopiedCmd(true);
                        setTimeout(() => setCopiedCmd(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-brand px-2.5 py-1 text-xs font-semibold text-white"
                    >
                      <Copy className="h-3 w-3" /> {copiedCmd ? '已复制' : '复制'}
                    </button>
                  </div>
                </div>
              )}
              {unlockErr && <p className="text-xs text-rose-500">{unlockErr}</p>}
            </div>
          ) : (
            <form onSubmit={handleSubmitScore} className="space-y-4">
              {(justBoundNotice || !cardSaved) && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                  <span>
                    {justBoundNotice
                      ? 'QQ 号绑定成功！请立刻下载凭证卡 PNG 妥善保管，丢失密钥无法找回或重新绑定。'
                      : '还没下载凭证卡 PNG？换设备或清缓存后需凭此卡登录和领奖核验。'}
                  </span>
                  <button
                    type="button"
                    disabled={cardBusy}
                    onClick={handleDownloadCard}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                  >
                    {cardBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                    下载凭证卡 PNG
                  </button>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-border bg-surface-soft/50 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="design-score" className="text-sm font-semibold text-ink">
                      法术设计
                    </label>
                    <span className="text-xl font-extrabold text-brand tabular-nums">
                      {designScore}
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
                  <div className="flex justify-between text-[11px] text-ink-faint">
                    <span>1</span>
                    <span>5</span>
                    <span>10</span>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-surface-soft/50 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="doc-score" className="text-sm font-semibold text-ink">
                      文档可读性
                    </label>
                    <span className="text-xl font-extrabold text-brand tabular-nums">
                      {docScore}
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
                  <div className="flex justify-between text-[11px] text-ink-faint">
                    <span>1</span>
                    <span>5</span>
                    <span>10</span>
                  </div>
                </div>
              </div>

              <textarea
                rows={3}
                maxLength={500}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="选填短评（揭榜后将随昵称与印记公开）"
                className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:outline-none"
              />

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
                  siteKey={siteKey}
                  onToken={setScoreToken}
                  resetSignal={scoreReset}
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="ml-auto inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {entry.my_score ? '更新评议' : '提交评议'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* 归档期得分明细 */}
      {phase === 'ARCHIVED' && breakdown && (
        <section className="space-y-5">
          <div className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-ink">评分明细</h2>
                <p className="text-xs text-ink-muted">
                  有效票 {breakdown.valid_review_count} / 总票 {breakdown.raw_review_count}
                </p>
              </div>
              {breakdown.final_score !== null && (
                <div className="text-3xl font-extrabold text-brand tabular-nums">
                  {breakdown.final_score.toFixed(2)}
                </div>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-border text-xs text-ink-muted">
                    <th className="py-2 pr-4 font-semibold">角色组</th>
                    <th className="py-2 pr-4 font-semibold">票数</th>
                    <th className="py-2 pr-4 font-semibold">法术设计</th>
                    <th className="py-2 pr-4 font-semibold">文档可读性</th>
                    <th className="py-2 font-semibold">综合均分</th>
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
                              截尾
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
            <div className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-6 space-y-3">
              <h3 className="text-base font-bold text-ink">评语（{entry.scores.length}）</h3>
              <div className="space-y-2.5">
                {entry.scores.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl border border-border bg-surface-soft/50 p-3.5 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink">
                        {s.voter_nickname} <span className="font-normal text-ink-muted">· {ROLE_LABELS[s.voter_role]}</span>
                      </span>
                      <span className="font-semibold tabular-nums text-ink">
                        设计 {s.design_score} / 文档 {s.doc_score}
                      </span>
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
