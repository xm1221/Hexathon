import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  REVIEW_STATUS_LABELS,
  ROLE_LABELS,
  type AddonItem,
  type EnvManifest,
} from '../shared/types';
import { parsePatternSecretInput } from '../shared/patternAuth';
import {
  pollBindStatus,
  previewPatternSecret,
  requestBindCode,
  saveMyEntry,
} from '../lib/api';
import { generateCredentialCardPng } from '../lib/credentialCard';
import { useSession } from '../lib/session';
import { SecretInputBox } from '../components/SecretInputBox';
import { SigilMatrix } from '../components/SigilMatrix';
import { TurnstileWidget } from '../components/TurnstileWidget';
import { ContestMarkdownEditor } from '../components/ContestMarkdownEditor';

const DEFAULT_MARKDOWN = `## 法术简介

一句话介绍这个法术的效果与亮点。

## 完整法术

\`\`\`hex
hexcasting:get_caster
hexcasting:entity_pos/eye
Numerical Reflection: 5
\`\`\`

## 实现思路与用法

补充原理解析、媒质消耗或注意事项（插图可使用外链 Markdown 语法）。
`;

const DEFAULT_ENV: EnvManifest = {
  is_vanilla: true,
  mc_version: '1.20.1',
  loader: 'Fabric',
  hex_version: '0.11.4',
  addons: [],
  notes: '',
};

const EMPTY_ADDON: AddonItem = {
  name: '',
  version: '',
  release_url: '',
  release_date: '',
};

export function SubmitPage() {
  const {
    config,
    refreshConfig,
    secret,
    identity,
    myEntry,
    unlock,
    setBoundSession,
    setMyEntry,
    setReviewsGiven,
  } = useSession();

  const phase = config?.phase ?? 'PREP';
  const rules = config?.rules;
  const siteKey = config?.turnstile_site_key || '';

  const [authTab, setAuthTab] = useState<'new' | 'unlock'>('new');
  const [draftSecret, setDraftSecret] = useState('');
  const [draftNick, setDraftNick] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // 可选 QQ 群绑定（仅评议打分需要，投稿无需绑定）
  const [bindPanelOpen, setBindPanelOpen] = useState(false);
  const [bindToken, setBindToken] = useState('');
  const [bindReset, setBindReset] = useState(0);
  const [bindBusy, setBindBusy] = useState(false);
  const [bindError, setBindError] = useState('');
  const [pendingBind, setPendingBind] = useState<{
    code: string;
    expires_at: string;
    public_sigil_32: string;
    bind_command: string;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const [sigilOpen, setSigilOpen] = useState(false);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardNotice, setCardNotice] = useState('');

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [docMarkdown, setDocMarkdown] = useState(DEFAULT_MARKDOWN);
  const [envManifest, setEnvManifest] = useState<EnvManifest>(DEFAULT_ENV);
  const [submitToken, setSubmitToken] = useState('');
  const [submitReset, setSubmitReset] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (myEntry) {
      setTitle(myEntry.title);
      setSummary(myEntry.summary);
      setDocMarkdown(myEntry.doc_markdown);
      setEnvManifest(myEntry.env_manifest);
    }
  }, [myEntry]);

  useEffect(() => {
    if (identity?.nickname && !draftNick) {
      setDraftNick(identity.nickname);
    }
  }, [identity?.nickname, draftNick]);

  // 轮询可选 QQ 群绑定
  useEffect(() => {
    if (!pendingBind || !secret) return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await pollBindStatus(pendingBind.code);
        if (!alive) return;
        if (res.status === 'completed' && res.identity) {
          setBoundSession(secret, res.identity);
          setPendingBind(null);
          setBindPanelOpen(false);
          void refreshConfig();
          unlock(secret).catch(() => {});
        } else if (res.status === 'expired') {
          setPendingBind(null);
          setBindError('绑定码已过期，请重新获取。');
        }
      } catch {
        // ignore transient error
      }
    };
    const timer = setInterval(poll, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [pendingBind, secret, refreshConfig, setBoundSession, unlock]);

  const parsedDraft = useMemo(() => parsePatternSecretInput(draftSecret), [draftSecret]);

  // 直接用图案密钥进入投稿工作台（无需绑定 QQ 群）
  const handleEnterWorkspace = async () => {
    setAuthError('');
    if (!parsedDraft.ok) {
      setAuthError(parsedDraft.error);
      return;
    }
    if (!acknowledged) {
      setAuthError('请先勾选保存密钥的确认项');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await previewPatternSecret(parsedDraft.canonical);
      if (res.exists) {
        setBoundSession(parsedDraft.canonical, res.identity);
        setMyEntry(res.entry);
        setReviewsGiven(res.reviews_given);
      } else {
        const nick =
          draftNick.trim() || `咒术师-${res.public_sigil_32.slice(0, 6).toUpperCase()}`;
        setBoundSession(parsedDraft.canonical, {
          id: 0,
          nickname: nick,
          role: 'contestant',
          qq_bound: false,
          public_sigil_32: res.public_sigil_32,
          sigil_vocab_ver: res.vocab_version,
          created_at: new Date().toISOString(),
        });
        setMyEntry(null);
      }
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : '初始化失败');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleUnlock = async (overrideSecret?: string) => {
    setAuthError('');
    const target = overrideSecret ?? draftSecret;
    const p = parsePatternSecretInput(target);
    if (!p.ok) {
      setAuthError(p.error);
      return;
    }
    setAuthBusy(true);
    try {
      await unlock(p.canonical);
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : '登录失败');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRequestOptionalBind = async () => {
    if (!secret) return;
    setBindError('');
    setBindBusy(true);
    try {
      const res = await requestBindCode({
        secret,
        turnstile_token: bindToken || undefined,
      });
      setBindReset((n) => n + 1);
      if (res.already_bound) {
        setBoundSession(secret, res.identity);
        setBindPanelOpen(false);
      } else {
        setPendingBind({
          code: res.code,
          expires_at: res.expires_at,
          public_sigil_32: res.public_sigil_32,
          bind_command: res.bind_command,
        });
      }
    } catch (e) {
      setBindError(e instanceof Error ? e.message : '获取绑定码失败');
      setBindReset((n) => n + 1);
    } finally {
      setBindBusy(false);
    }
  };

  const handleDownloadCard = async () => {
    if (!identity || !secret) return;
    const p = parsePatternSecretInput(secret);
    if (!p.ok) return;
    setCardBusy(true);
    setCardNotice('');
    try {
      const blob = await generateCredentialCardPng({
        edition: rules?.edition || 'Hexathon #1',
        theme: rules?.theme || 'anything cool',
        nickname: draftNick.trim() || identity.nickname,
        roleLabel: ROLE_LABELS[identity.role],
        canonicalSecret: p.canonical,
        patterns: p.patterns,
        publicSigil32: identity.public_sigil_32,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = (draftNick.trim() || identity.nickname)
        .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')
        .slice(0, 24);
      a.download = `hexathon-card-${safeName || 'contestant'}.png`;
      a.click();
      URL.revokeObjectURL(url);
      setCardNotice('凭证卡已保存，请妥善保管并勿发到群聊。');
    } catch (e) {
      setCardNotice(e instanceof Error ? e.message : '生成凭证卡失败');
    } finally {
      setCardBusy(false);
    }
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveMsg(null);
    if (!secret || !identity) return;
    setSaving(true);
    try {
      const res = await saveMyEntry({
        secret,
        nickname: draftNick.trim() || identity.nickname,
        title,
        summary,
        doc_markdown: docMarkdown,
        env_manifest: envManifest,
        turnstile_token: submitToken || undefined,
      });
      setBoundSession(secret, res.identity);
      setMyEntry(res.entry);
      setSubmitReset((n) => n + 1);
      setSaveMsg({
        ok: true,
        text:
          res.entry.review_status === 'approved'
            ? '作品已保存！请记得下载凭证卡 PNG，截稿前可随时改稿。'
            : '作品已保存，含附属清单等待审核。请记得下载凭证卡 PNG。',
      });
      void refreshConfig();
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : '保存失败',
      });
      setSubmitReset((n) => n + 1);
    } finally {
      setSaving(false);
    }
  };

  const updateAddon = (idx: number, patch: Partial<AddonItem>) => {
    setEnvManifest((prev) => ({
      ...prev,
      addons: prev.addons.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    }));
  };

  const addAddonRow = () => {
    setEnvManifest((prev) => ({
      ...prev,
      is_vanilla: false,
      addons: [...prev.addons, { ...EMPTY_ADDON }],
    }));
  };

  const removeAddonRow = (idx: number) => {
    setEnvManifest((prev) => ({
      ...prev,
      addons: prev.addons.filter((_, i) => i !== idx),
    }));
  };

  const isLocked = phase === 'VOTING' || phase === 'ARCHIVED';

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">
          {identity ? '作品投稿' : '投稿与登录'}
        </h1>
        {identity && myEntry && (
          <Link
            to={`/entries/${myEntry.id}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-brand-border bg-brand-soft px-3.5 py-2 text-xs font-semibold text-brand hover:opacity-90"
          >
            查看作品页 <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>

      {/* 未登录：直接用图案密钥投稿（无需绑群），或使用已有凭证登录 */}
      {!identity && (
        <section className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-border bg-surface-soft p-1 text-sm">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('new');
                  setAuthError('');
                }}
                className={`rounded-lg px-4 py-1.5 font-semibold transition-colors ${
                  authTab === 'new'
                    ? 'bg-surface-elevated text-brand shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                新建图案密钥投稿
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('unlock');
                  setAuthError('');
                }}
                className={`rounded-lg px-4 py-1.5 font-semibold transition-colors ${
                  authTab === 'unlock'
                    ? 'bg-surface-elevated text-brand shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                已有凭证登录
              </button>
            </div>
            <span className="text-xs text-ink-muted">投稿无需绑定 QQ 群，仅评议打分需要绑定</span>
          </div>

          <SecretInputBox
            key={authTab}
            value={draftSecret}
            onChange={(val) => setDraftSecret(val)}
            defaultMode={authTab === 'new' ? 'draw' : 'png'}
            allowGenerate={authTab === 'new'}
            onPngLoaded={(meta) => {
              if (authTab === 'unlock') {
                void handleUnlock(meta.secret);
              }
            }}
          />

          {authTab === 'new' ? (
            <div className="space-y-4">
              <div>
                <label htmlFor="contestant-nick" className="block text-xs font-semibold text-ink-muted mb-1">
                  参赛昵称（展示在作品页与凭证卡上）
                </label>
                <input
                  id="contestant-nick"
                  type="text"
                  maxLength={48}
                  value={draftNick}
                  onChange={(e) => setDraftNick(e.target.value)}
                  placeholder="留空则自动生成默认代号"
                  className="w-full sm:max-w-sm rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-ink focus:border-brand focus:outline-none"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-sm text-amber-900 dark:text-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded accent-brand"
                />
                <span>
                  我已保存凭证卡或图案密钥，知晓丢失后无法找回且主办方有合法理由不发奖品
                </span>
              </label>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={authBusy || !parsedDraft.ok || !acknowledged}
                  onClick={handleEnterWorkspace}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-45 transition-colors"
                >
                  {authBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                  进入投稿
                </button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={authBusy || !parsedDraft.ok}
                onClick={() => void handleUnlock()}
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-45"
              >
                {authBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                登录
              </button>
            </div>
          )}

          {authError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}
        </section>
      )}

      {/* 已进入投稿工作台 */}
      {identity && (
        <>
          <section className="rounded-2xl border border-brand-border bg-surface-elevated p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold text-ink">{draftNick.trim() || identity.nickname}</span>
                <span className="rounded-full border border-brand-border bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand">
                  {ROLE_LABELS[identity.role]}
                </span>
                {identity.qq_bound ? (
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    已绑群（可评议）
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setBindPanelOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-soft px-2.5 py-0.5 text-xs font-medium text-ink-muted hover:border-brand-border hover:text-brand"
                  >
                    <KeyRound className="h-3 w-3" /> 绑定 QQ 群（仅评议需要）
                  </button>
                )}
                {myEntry && (
                  <span className="rounded-full border border-border bg-surface-soft px-2.5 py-0.5 text-xs text-ink-muted">
                    {REVIEW_STATUS_LABELS[myEntry.review_status]}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSigilOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface-soft px-3 py-2 text-xs font-medium text-ink-muted hover:text-ink"
                >
                  公开印记 {sigilOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  disabled={cardBusy}
                  onClick={handleDownloadCard}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                >
                  {cardBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  下载凭证卡 PNG
                </button>
              </div>
            </div>

            {cardNotice && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400">{cardNotice}</p>
            )}

            {/* 可选 QQ 群绑定折叠区 */}
            {bindPanelOpen && !identity.qq_bound && (
              <div className="rounded-xl border border-brand-border bg-brand-soft/50 p-4 space-y-3">
                {pendingBind ? (
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> 等待群内绑定（5 分钟内有效）
                      </div>
                      <p className="text-xs text-ink-muted">在咒法学主群发送下方指令即可绑定，用于评议打分：</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="rounded-lg border border-brand-border bg-surface-elevated px-3 py-1.5 font-mono text-sm font-bold text-brand">
                        {pendingBind.bind_command}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(pendingBind.bind_command);
                          setCopiedCmd(true);
                          setTimeout(() => setCopiedCmd(false), 1600);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        <Copy className="h-3.5 w-3.5" /> {copiedCmd ? '已复制' : '复制'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-ink-muted">
                      投稿不需要绑群；如需在评议期给作品打分，可先在这里绑定 QQ 群。
                    </p>
                    <div className="flex items-center gap-3">
                      <TurnstileWidget
                        siteKey={siteKey}
                        onToken={setBindToken}
                        resetSignal={bindReset}
                      />
                      <button
                        type="button"
                        disabled={bindBusy}
                        onClick={handleRequestOptionalBind}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-45"
                      >
                        {bindBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                        获取绑定码
                      </button>
                    </div>
                  </div>
                )}
                {bindError && <p className="text-xs text-rose-500">{bindError}</p>}
              </div>
            )}

            {sigilOpen && <SigilMatrix sigilHex={identity.public_sigil_32} />}
          </section>

          <form onSubmit={handleSaveEntry} className="space-y-5">
            {phase === 'PREP' && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                当前为筹备期，可先试写并下载凭证卡，开赛进入投稿期后开放提交。
              </div>
            )}
            {isLocked && (
              <div className="rounded-xl border border-border bg-surface-soft px-4 py-2.5 text-xs text-ink-muted">
                已截稿，作品当前为只读状态。
              </div>
            )}

            <div className="rounded-2xl border border-border bg-surface-elevated p-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {!identity.qq_bound && (
                  <div className="sm:col-span-2">
                    <label htmlFor="entry-nick" className="block text-xs font-semibold text-ink-muted mb-1">
                      作者昵称
                    </label>
                    <input
                      id="entry-nick"
                      type="text"
                      maxLength={48}
                      disabled={isLocked}
                      value={draftNick}
                      onChange={(e) => setDraftNick(e.target.value)}
                      placeholder="展示在作品页的昵称"
                      className="w-full sm:max-w-sm rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-ink focus:border-brand focus:outline-none disabled:opacity-60"
                    />
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label htmlFor="entry-title" className="block text-xs font-semibold text-ink-muted mb-1">
                    作品标题 *
                  </label>
                  <input
                    id="entry-title"
                    type="text"
                    required
                    disabled={isLocked}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="给你的法术起个名字"
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-ink focus:border-brand focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="entry-summary" className="block text-xs font-semibold text-ink-muted mb-1">
                    一句话简介
                  </label>
                  <input
                    id="entry-summary"
                    type="text"
                    maxLength={260}
                    disabled={isLocked}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder="展示在作品广场卡片上"
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-ink focus:border-brand focus:outline-none disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-border space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">运行环境</span>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={isLocked}
                      checked={envManifest.is_vanilla}
                      onChange={(e) =>
                        setEnvManifest((prev) => ({
                          ...prev,
                          is_vanilla: e.target.checked,
                          addons: e.target.checked
                            ? []
                            : prev.addons.length
                              ? prev.addons
                              : [{ ...EMPTY_ADDON }],
                        }))
                      }
                      className="h-4 w-4 accent-brand"
                    />
                    纯原版 Hex Casting
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">MC 版本 *</label>
                    <input
                      type="text"
                      required
                      disabled={isLocked}
                      value={envManifest.mc_version}
                      onChange={(e) => setEnvManifest({ ...envManifest, mc_version: e.target.value })}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">加载器 *</label>
                    <select
                      disabled={isLocked}
                      value={envManifest.loader}
                      onChange={(e) =>
                        setEnvManifest({ ...envManifest, loader: e.target.value as EnvManifest['loader'] })
                      }
                      className="w-full rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-ink"
                    >
                      {(['Fabric', 'Forge', 'Both', 'Quilt', 'NeoForge', 'Other'] as const).map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">Hex Casting 版本</label>
                    <input
                      type="text"
                      disabled={isLocked}
                      value={envManifest.hex_version}
                      onChange={(e) => setEnvManifest({ ...envManifest, hex_version: e.target.value })}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-ink"
                    />
                  </div>
                </div>

                {!envManifest.is_vanilla && (
                  <div className="space-y-2.5 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-ink-muted">
                        附属发布截止日：{rules?.addon_cutoff_date || '2026-12-31'}
                      </span>
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={addAddonRow}
                          className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand"
                        >
                          <Plus className="h-3.5 w-3.5" /> 添加附属
                        </button>
                      )}
                    </div>

                    {envManifest.addons.map((addon, idx) => (
                      <div
                        key={idx}
                        className="grid gap-2 sm:grid-cols-[1.2fr_0.8fr_1.6fr_0.9fr_auto] items-center rounded-xl border border-border bg-surface-soft/50 p-2.5"
                      >
                        <input
                          type="text"
                          required
                          disabled={isLocked}
                          value={addon.name}
                          onChange={(e) => updateAddon(idx, { name: e.target.value })}
                          placeholder="附属名称"
                          className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
                        />
                        <input
                          type="text"
                          required
                          disabled={isLocked}
                          value={addon.version}
                          onChange={(e) => updateAddon(idx, { version: e.target.value })}
                          placeholder="版本号"
                          className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
                        />
                        <input
                          type="url"
                          required
                          disabled={isLocked}
                          value={addon.release_url}
                          onChange={(e) => updateAddon(idx, { release_url: e.target.value })}
                          placeholder="发布页链接 (Modrinth / CF / GitHub)"
                          className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
                        />
                        <input
                          type="date"
                          disabled={isLocked}
                          value={addon.release_date}
                          onChange={(e) => updateAddon(idx, { release_date: e.target.value })}
                          className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
                        />
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => removeAddonRow(idx)}
                            className="rounded-lg p-1.5 text-ink-muted hover:text-rose-500"
                            aria-label="删除"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <ContestMarkdownEditor
              value={docMarkdown}
              onChange={setDocMarkdown}
              title={title}
              author={draftNick.trim() || identity.nickname}
              readOnly={isLocked}
              editorUrl={rules?.editor_url}
              onImportMeta={(meta) => {
                if (meta.title && !title) setTitle(meta.title);
                if (meta.description && !summary) setSummary(meta.description);
              }}
            />

            {saveMsg && (
              <div
                className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
                  saveMsg.ok
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                {saveMsg.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <span>{saveMsg.text}</span>
              </div>
            )}

            {phase === 'SUBMISSION' && (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <TurnstileWidget
                  siteKey={siteKey}
                  onToken={setSubmitToken}
                  resetSignal={submitReset}
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="ml-auto inline-flex items-center gap-2 rounded-xl bg-brand px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  {myEntry ? '更新作品' : '提交作品'}
                </button>
              </div>
            )}
          </form>
        </>
      )}
    </div>
  );
}
