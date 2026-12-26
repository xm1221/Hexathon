import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  PHASE_LABELS,
  REVIEW_STATUS_LABELS,
  ROLE_LABELS,
  type AddonItem,
  type EnvManifest,
} from '../shared/types';
import { parsePatternSecretInput } from '../shared/patternAuth';
import {
  pollBindStatus,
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

用一两句话概括这个法术做了什么、为什么很酷。

## 效果与核心思路

阐述设计灵感、栈结构或数学推导（如需配图请使用外链图床 Markdown 图片语法 \`![](https://...)\`）。

## 完整法术清单

\`\`\`hex
// 在此写入你的法术，支持 HexParse 名称、注册名或笔顺
hexcasting:get_caster
hexcasting:entity_pos/eye
Numerical Reflection: 5
\`\`\`

## 分步栈推演（可选）

\`\`\`hextrace
step: hexcasting:get_caster | 意识之精思
stack:
+ entity_施法者
---
step: hexcasting:entity_pos/eye | 指南针之纯化
stack:
- entity_施法者
+ vec_0_65.6_0
\`\`\`

## 使用说明与注意事项

说明施法条件、媒质消耗以及已知边界情况。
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
    updateRole,
  } = useSession();

  const phase = config?.phase ?? 'PREP';
  const rules = config?.rules;
  const siteKey = config?.turnstile_site_key || '';

  // 未解锁状态：绑定 / 解锁 Tab
  const [authTab, setAuthTab] = useState<'bind' | 'unlock'>('bind');
  const [draftSecret, setDraftSecret] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // 6 位短码轮询状态
  const [pendingBind, setPendingBind] = useState<{
    code: string;
    expires_at: string;
    public_sigil_32: string;
    bind_command: string;
    canonical: string;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [justBoundBanner, setJustBoundBanner] = useState(false);

  // PNG 下载状态
  const [cardBusy, setCardBusy] = useState(false);
  const [cardNotice, setCardNotice] = useState('');

  // 稿件编辑表单
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [docMarkdown, setDocMarkdown] = useState(DEFAULT_MARKDOWN);
  const [envManifest, setEnvManifest] = useState<EnvManifest>(DEFAULT_ENV);
  const [submitToken, setSubmitToken] = useState('');
  const [submitReset, setSubmitReset] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 同步已有稿件到表单
  useEffect(() => {
    if (myEntry) {
      setTitle(myEntry.title);
      setSummary(myEntry.summary);
      setDocMarkdown(myEntry.doc_markdown);
      setEnvManifest(myEntry.env_manifest);
    }
  }, [myEntry]);

  // 轮询短码绑定状态
  useEffect(() => {
    if (!pendingBind) return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await pollBindStatus(pendingBind.code);
        if (!alive) return;
        if (res.status === 'completed' && res.identity) {
          setBoundSession(pendingBind.canonical, res.identity);
          setPendingBind(null);
          setJustBoundBanner(true);
          void refreshConfig();
          // 若是换绑场景，尝试同步已有的作品
          unlock(pendingBind.canonical).catch(() => {});
        } else if (res.status === 'expired') {
          setPendingBind(null);
          setAuthError('绑定短码已过 5 分钟有效期，请重新申请。');
        }
      } catch {
        // 网络抖动忽略，下一轮重试
      }
    };
    const timer = setInterval(poll, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [pendingBind, refreshConfig, setBoundSession, unlock]);

  const parsedDraft = useMemo(() => parsePatternSecretInput(draftSecret), [draftSecret]);

  const handleRequestCode = async () => {
    setAuthError('');
    if (!parsedDraft.ok) {
      setAuthError(parsedDraft.error);
      return;
    }
    if (!acknowledged) {
      setAuthError('请先勾选保存私钥与遗失免责确认项');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await requestBindCode({
        secret: parsedDraft.canonical,
        turnstile_token: turnstileToken || undefined,
      });
      setTurnstileReset((n) => n + 1);
      if (res.already_bound) {
        await unlock(parsedDraft.canonical);
        setJustBoundBanner(false);
      } else {
        setPendingBind({
          code: res.code,
          expires_at: res.expires_at,
          public_sigil_32: res.public_sigil_32,
          bind_command: res.bind_command,
          canonical: parsedDraft.canonical,
        });
      }
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : '申请短码失败');
      setTurnstileReset((n) => n + 1);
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
      setAuthError(e instanceof Error ? e.message : '解锁身份失败');
    } finally {
      setAuthBusy(false);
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
        nickname: identity.nickname,
        roleLabel: ROLE_LABELS[identity.role],
        canonicalSecret: p.canonical,
        patterns: p.patterns,
        publicSigil32: identity.public_sigil_32,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = identity.nickname.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_').slice(0, 24);
      a.download = `hexathon-credential-${safeName || identity.id}.png`;
      a.click();
      URL.revokeObjectURL(url);
      setCardNotice('凭证卡 PNG 已下载（含 tEXt 元数据，后续可直接拖入本页登录与 /verify 核验）。');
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
        title,
        summary,
        doc_markdown: docMarkdown,
        env_manifest: envManifest,
        turnstile_token: submitToken || undefined,
      });
      setMyEntry(res.entry);
      updateRole(res.role);
      setSubmitReset((n) => n + 1);
      setSaveMsg({
        ok: true,
        text:
          res.entry.review_status === 'approved'
            ? '作品已保存并自动通过纯原版核验！截稿前可随时回来修改。'
            : '作品已保存，附属环境清单已提交至人工时间线核验队列。',
      });
      void refreshConfig();
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : '保存作品失败',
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
            身份绑定与作品投稿
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            当前阶段：<strong className="text-ink">{PHASE_LABELS[phase]}</strong> · 使用图案私钥无密码认证，零敏感信息进群
          </p>
        </div>
        {identity && myEntry && (
          <Link
            to={`/entries/${myEntry.id}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-brand-border bg-brand-soft px-3.5 py-2 text-xs font-semibold text-brand hover:opacity-90"
          >
            查看我的作品详情页 <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>

      {/* 未解锁：身份绑定或解锁 */}
      {!identity && (
        <section className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-7 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div className="inline-flex rounded-xl border border-border bg-surface-soft p-1 text-sm">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('bind');
                  setAuthError('');
                }}
                className={`rounded-lg px-4 py-1.5 font-semibold transition-colors ${
                  authTab === 'bind'
                    ? 'bg-surface-elevated text-brand shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                首次参与 · 生成私钥并绑定群身份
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
                已有凭证 · 拖图 / 粘贴私钥登录
              </button>
            </div>
            <span className="text-xs text-ink-muted">
              支持拖入凭证卡 PNG 自动解析
            </span>
          </div>

          <SecretInputBox
            value={draftSecret}
            onChange={(val) => {
              setDraftSecret(val);
              setPendingBind(null);
            }}
            allowGenerate={authTab === 'bind'}
            allowDraw={authTab === 'bind'}
            onPngLoaded={(meta) => {
              if (authTab === 'unlock') {
                void handleUnlock(meta.secret);
              }
            }}
          />

          {authTab === 'bind' ? (
            <div className="space-y-4">
              <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-sm text-amber-900 dark:text-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded accent-brand"
                />
                <span className="leading-relaxed">
                  <strong>必勾确认：</strong>我已保存凭证卡或角序列，知晓丢失后无法找回且主办方有合法理由不发奖品
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <TurnstileWidget
                  siteKey={siteKey}
                  onToken={setTurnstileToken}
                  resetSignal={turnstileReset}
                />
                <button
                  type="button"
                  disabled={authBusy || !parsedDraft.ok || !acknowledged}
                  onClick={handleRequestCode}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-45 transition-colors"
                >
                  {authBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                  生成 6 位 QQ 群绑定短码
                </button>
              </div>

              {/* 展示短码与轮询状态 */}
              {pendingBind && (
                <div className="rounded-2xl border border-brand-border bg-brand-soft/60 p-5 space-y-5">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-2 text-xs font-semibold text-brand">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        等待群内机器人核销短码（5 分钟内有效，自动轮询中…）
                      </div>
                      <p className="text-sm text-ink">
                        请复制下方指令，发送到<strong>咒法学主群</strong>（切勿把私钥图案发进群聊！）：
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="rounded-xl border border-brand-border bg-surface-elevated px-4 py-2 font-mono text-base font-bold tracking-wider text-brand">
                        {pendingBind.bind_command}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(pendingBind.bind_command);
                          setCopiedCmd(true);
                          setTimeout(() => setCopiedCmd(false), 1600);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-brand px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-brand-hover"
                      >
                        <Copy className="h-3.5 w-3.5" /> {copiedCmd ? '已复制' : '复制指令'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 text-xs font-medium text-ink-muted">
                      即将绑定的 32 位公开印记预览（绑定后将作为你的唯一公开标识挂在作品页）：
                    </div>
                    <SigilMatrix sigilHex={pendingBind.public_sigil_32} />
                  </div>
                </div>
              )}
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
                验证私钥并进入创作台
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

      {/* 已解锁：凭证卡与作品投稿/改稿表单 */}
      {identity && (
        <>
          <section className="rounded-2xl border border-brand-border bg-surface-elevated p-5 sm:p-6 space-y-4">
            {justBoundBanner && (
              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5 text-emerald-500" />
                <div>
                  <strong>QQ 群身份绑定成功！</strong>请立刻点击右侧按钮下载你的<strong>防丢凭证卡 PNG</strong> 并妥善备份（改稿、盲评与赛后领奖核验均需此凭证）。
                </div>
              </div>
            )}

            <div className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-center">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-lg font-bold text-ink">{identity.nickname}</span>
                  <span className="rounded-full border border-brand-border bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand">
                    {ROLE_LABELS[identity.role]}
                  </span>
                  {myEntry && (
                    <span className="rounded-full border border-border bg-surface-soft px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                      稿件状态：{REVIEW_STATUS_LABELS[myEntry.review_status]}
                    </span>
                  )}
                </div>
                <p className="text-xs text-ink-muted">
                  私钥仅保存在当前页面内存中，刷新页面后可再次拖入凭证卡 PNG 恢复会话。
                </p>
              </div>

              <button
                type="button"
                disabled={cardBusy}
                onClick={handleDownloadCard}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-50"
              >
                {cardBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                下载防丢凭证卡 PNG
              </button>
            </div>

            {cardNotice && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400">{cardNotice}</p>
            )}

            <SigilMatrix sigilHex={identity.public_sigil_32} />
          </section>

          {/* 投稿/改稿表单 */}
          <form onSubmit={handleSaveEntry} className="space-y-6">
            {phase !== 'SUBMISSION' && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3.5 text-sm text-amber-900 dark:text-amber-200">
                <Sparkles className="h-4.5 w-4.5 shrink-0 mt-0.5" />
                <div>
                  {phase === 'PREP'
                    ? '当前处于筹备期：你可以在下方自由编写与实时预览文档，待开赛进入投稿期后即可一键提交。'
                    : '投稿期已结束，当前稿件已锁定为只读状态。'}
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-6 space-y-5">
              <h2 className="text-lg font-bold text-ink">1. 作品基本信息</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="entry-title" className="block text-xs font-semibold text-ink-muted mb-1.5">
                    作品标题 *
                  </label>
                  <input
                    id="entry-title"
                    type="text"
                    required
                    disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="例如：无需媒质的递归空间折叠术 / 零依赖咒法状态机"
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="entry-summary" className="block text-xs font-semibold text-ink-muted mb-1.5">
                    一句话简介（展示在作品广场卡片，不超过 260 字）
                  </label>
                  <input
                    id="entry-summary"
                    type="text"
                    maxLength={260}
                    disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder="简要介绍法术亮点、玩法效果或文档特色"
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:outline-none disabled:opacity-60"
                  />
                </div>
              </div>
            </div>

            {/* 结构化运行环境清单 */}
            <div className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-ink">2. 结构化运行环境清单（必填）</h2>
                  <p className="text-xs text-ink-muted">
                    纯原版作品免审直通；含附属作品须填写版本与发布链接，由主办方核验发布时间线（截止 {rules?.addon_cutoff_date || '2026-12-31'}）。
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface-soft px-3.5 py-2 text-sm font-medium text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                    checked={envManifest.is_vanilla}
                    onChange={(e) =>
                      setEnvManifest((prev) => ({
                        ...prev,
                        is_vanilla: e.target.checked,
                        addons: e.target.checked ? [] : prev.addons.length ? prev.addons : [{ ...EMPTY_ADDON }],
                      }))
                    }
                    className="h-4 w-4 accent-brand"
                  />
                  纯原版 Hex Casting（无任何附属）
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">Minecraft 版本 *</label>
                  <input
                    type="text"
                    required
                    disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                    value={envManifest.mc_version}
                    onChange={(e) => setEnvManifest({ ...envManifest, mc_version: e.target.value })}
                    placeholder="1.20.1"
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">加载器 *</label>
                  <select
                    disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                    value={envManifest.loader}
                    onChange={(e) =>
                      setEnvManifest({ ...envManifest, loader: e.target.value as EnvManifest['loader'] })
                    }
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink"
                  >
                    {(['Fabric', 'Forge', 'Both', 'Quilt', 'NeoForge', 'Other'] as const).map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">Hex Casting 版本</label>
                  <input
                    type="text"
                    disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                    value={envManifest.hex_version}
                    onChange={(e) => setEnvManifest({ ...envManifest, hex_version: e.target.value })}
                    placeholder="0.11.4"
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>
              </div>

              {!envManifest.is_vanilla && (
                <div className="space-y-3 pt-2 border-t border-border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">依赖附属清单</span>
                    {phase !== 'VOTING' && phase !== 'ARCHIVED' && (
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
                      className="grid gap-2.5 sm:grid-cols-[1.2fr_0.8fr_1.6fr_0.9fr_auto] items-center rounded-xl border border-border bg-surface-soft/50 p-3"
                    >
                      <input
                        type="text"
                        required
                        disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                        value={addon.name}
                        onChange={(e) => updateAddon(idx, { name: e.target.value })}
                        placeholder="附属名（如 Hexal）"
                        className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
                      />
                      <input
                        type="text"
                        required
                        disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                        value={addon.version}
                        onChange={(e) => updateAddon(idx, { version: e.target.value })}
                        placeholder="版本（如 0.2.19）"
                        className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
                      />
                      <input
                        type="url"
                        required
                        disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                        value={addon.release_url}
                        onChange={(e) => updateAddon(idx, { release_url: e.target.value })}
                        placeholder="发布页链接（Modrinth / CF / GitHub）"
                        className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
                      />
                      <input
                        type="date"
                        disabled={phase === 'VOTING' || phase === 'ARCHIVED'}
                        value={addon.release_date}
                        onChange={(e) => updateAddon(idx, { release_date: e.target.value })}
                        className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
                      />
                      {phase !== 'VOTING' && phase !== 'ARCHIVED' && (
                        <button
                          type="button"
                          onClick={() => removeAddonRow(idx)}
                          className="rounded-lg p-1.5 text-ink-muted hover:text-rose-500"
                          aria-label="移除该附属"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Markdown 编辑器 */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-ink">3. 法术设计与讲解文档（Markdown）</h2>
                <span className="text-xs text-ink-muted">
                  原生支持 <code className="font-mono">```hex</code> / <code className="font-mono">:pat[...]</code> / <code className="font-mono">:iota[...]</code>，插图请使用外链图床
                </span>
              </div>
              <ContestMarkdownEditor
                value={docMarkdown}
                onChange={setDocMarkdown}
                title={title}
                author={identity.nickname}
                readOnly={phase === 'VOTING' || phase === 'ARCHIVED'}
                editorUrl={rules?.editor_url}
                onImportMeta={(meta) => {
                  if (meta.title && !title) setTitle(meta.title);
                  if (meta.description && !summary) setSummary(meta.description);
                }}
              />
            </div>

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
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface-elevated p-4 sm:p-5">
                <TurnstileWidget
                  siteKey={siteKey}
                  onToken={setSubmitToken}
                  resetSignal={submitReset}
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  {myEntry ? '更新参赛作品' : '提交参赛作品'}
                </button>
              </div>
            )}
          </form>
        </>
      )}
    </div>
  );
}
