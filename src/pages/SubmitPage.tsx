import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { REVIEW_STATUS_LABELS, ROLE_LABELS } from '../shared/types';
import { parsePatternSecretInput } from '../shared/patternAuth';
import { previewPatternSecret, saveMyEntry } from '../lib/api';
import { generateCredentialCardPng } from '../lib/credentialCard';
import { parseFrontmatterMarkdown } from '../lib/frontmatter';
import { useSession } from '../lib/session';
import { SecretInputBox } from '../components/SecretInputBox';
import { SigilMatrix } from '../components/SigilMatrix';
import { TurnstileWidget } from '../components/TurnstileWidget';
import { HexMarkdownPreview } from '../components/HexMarkdownPreview';

const MAX_DOC_CHARS = 120_000;

interface LocalDraft {
  title: string;
  summary: string;
  docMarkdown: string;
  docFilename: string;
  spellCode: string;
  spellFilename: string;
}

function cardSavedKey(sigil: string): string {
  return `hexathon-card-saved-${sigil}`;
}

function draftKey(sigil: string): string {
  return `hexathon-draft-${sigil}`;
}

function readCardSaved(sigil: string): boolean {
  try {
    return localStorage.getItem(cardSavedKey(sigil)) === '1';
  } catch {
    return false;
  }
}

function markCardSaved(sigil: string) {
  try {
    localStorage.setItem(cardSavedKey(sigil), '1');
  } catch {
    // ignore
  }
}

function readDraft(sigil: string): LocalDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(sigil));
    if (!raw) return null;
    return JSON.parse(raw) as LocalDraft;
  } catch {
    return null;
  }
}

function writeDraft(sigil: string, draft: LocalDraft) {
  try {
    if (
      !draft.title.trim() &&
      !draft.summary.trim() &&
      !draft.docMarkdown.trim() &&
      !draft.spellCode.trim()
    ) {
      localStorage.removeItem(draftKey(sigil));
    } else {
      localStorage.setItem(draftKey(sigil), JSON.stringify(draft));
    }
  } catch {
    // ignore
  }
}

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
  const [draftSecret, setDraftSecret] = useState(() => (secret && !identity ? secret : ''));
  const [authToken, setAuthToken] = useState('');
  const [authReset, setAuthReset] = useState(0);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [sigilOpen, setSigilOpen] = useState(false);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardNotice, setCardNotice] = useState('');
  const [cardSaved, setCardSaved] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  // 投稿表单：作品名、简介、Markdown 文档、法术文件 (.txt / .hexparse)
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [docMarkdown, setDocMarkdown] = useState('');
  const [docFilename, setDocFilename] = useState('');
  const [docPreview, setDocPreview] = useState(false);
  const [docDragOver, setDocDragOver] = useState(false);

  const [spellCode, setSpellCode] = useState('');
  const [spellFilename, setSpellFilename] = useState('');
  const [spellPreview, setSpellPreview] = useState(false);
  const [spellDragOver, setSpellDragOver] = useState(false);

  const [draftRestored, setDraftRestored] = useState(false);
  const [submitToken, setSubmitToken] = useState('');
  const [submitReset, setSubmitReset] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const mdFileRef = useRef<HTMLInputElement | null>(null);
  const spellFileRef = useRef<HTMLInputElement | null>(null);
  const hydratedSigilRef = useRef('');

  useEffect(() => {
    if (!identity) {
      hydratedSigilRef.current = '';
      setCardSaved(false);
      setAcknowledged(false);
      setDraftRestored(false);
      return;
    }
    const sigil = identity.public_sigil_32;
    const saved = readCardSaved(sigil);
    setCardSaved(saved);
    if (saved || myEntry) setAcknowledged(true);

    if (myEntry) {
      hydratedSigilRef.current = sigil;
      setTitle(myEntry.title);
      setSummary(myEntry.summary);
      setDocMarkdown(myEntry.doc_markdown);
      setSpellCode(myEntry.spell_code || '');
      setSpellFilename(myEntry.spell_filename || '');
      setDraftRestored(false);
    } else if (hydratedSigilRef.current !== sigil) {
      hydratedSigilRef.current = sigil;
      const local = readDraft(sigil);
      if (local) {
        setTitle(local.title || '');
        setSummary(local.summary || '');
        setDocMarkdown(local.docMarkdown || '');
        setDocFilename(local.docFilename || '');
        setSpellCode(local.spellCode || '');
        setSpellFilename(local.spellFilename || '');
        setDraftRestored(true);
      } else {
        setTitle('');
        setSummary('');
        setDocMarkdown('');
        setDocFilename('');
        setSpellCode('');
        setSpellFilename('');
        setDraftRestored(false);
      }
    }
  }, [identity, myEntry]);

  // 自动暂存草稿到本地（仅在尚未提交过或正在编辑未锁定作品时）
  useEffect(() => {
    if (!identity || myEntry || phase === 'VOTING' || phase === 'ARCHIVED') return;
    writeDraft(identity.public_sigil_32, {
      title,
      summary,
      docMarkdown,
      docFilename,
      spellCode,
      spellFilename,
    });
  }, [identity, myEntry, phase, title, summary, docMarkdown, docFilename, spellCode, spellFilename]);

  const parsedDraft = useMemo(() => parsePatternSecretInput(draftSecret), [draftSecret]);

  const handleEnterWorkspace = async () => {
    setAuthError('');
    if (!parsedDraft.ok) {
      setAuthError(parsedDraft.error);
      return;
    }
    setAuthBusy(true);
    try {
      const res = await previewPatternSecret(parsedDraft.canonical, authToken || undefined);
      setAuthReset((n) => n + 1);
      if (res.exists) {
        setBoundSession(parsedDraft.canonical, res.identity, res.session_token);
        setMyEntry(res.entry);
        setReviewsGiven(res.reviews_given);
      } else {
        const nick = `#${res.public_sigil_32.slice(0, 6).toUpperCase()}`;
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
      setAuthReset((n) => n + 1);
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
      await unlock(p.canonical, authToken || undefined);
      setAuthReset((n) => n + 1);
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : '登录失败');
      setAuthReset((n) => n + 1);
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
        roleLabel: identity.id === 0 ? '待提交' : ROLE_LABELS[identity.role],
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
      markCardSaved(identity.public_sigil_32);
      setCardSaved(true);
      setAcknowledged(true);
      setCardNotice('凭证卡已保存，请妥善保管并勿发到群聊。');
    } catch (e) {
      setCardNotice(e instanceof Error ? e.message : '生成凭证卡失败');
    } finally {
      setCardBusy(false);
    }
  };

  const loadMarkdownFile = async (file: File) => {
    const raw = await file.text();
    const parsed = parseFrontmatterMarkdown(raw);
    setDocMarkdown(parsed.body);
    setDocFilename(file.name);
    if (parsed.title && !title.trim()) setTitle(parsed.title);
    if (parsed.description && !summary.trim()) setSummary(parsed.description);
  };

  const loadSpellFile = async (file: File) => {
    const text = await file.text();
    setSpellCode(text.replace(/\r\n/g, '\n'));
    setSpellFilename(file.name);
  };

  const clearLocalDraft = () => {
    if (!identity) return;
    try {
      localStorage.removeItem(draftKey(identity.public_sigil_32));
    } catch {
      // ignore
    }
    setTitle('');
    setSummary('');
    setDocMarkdown('');
    setDocFilename('');
    setSpellCode('');
    setSpellFilename('');
    setDraftRestored(false);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveMsg(null);
    if (!secret || !identity) return;
    if (!myEntry && !cardSaved && !acknowledged) {
      setSaveMsg({
        ok: false,
        text: '提交前请先下载凭证卡 PNG 或勾选保存确认项。',
      });
      return;
    }
    setSaving(true);
    try {
      const res = await saveMyEntry({
        secret,
        title,
        summary,
        doc_markdown: docMarkdown,
        spell_code: spellCode,
        spell_filename: spellFilename,
        turnstile_token: submitToken || undefined,
      });
      try {
        localStorage.removeItem(draftKey(res.identity.public_sigil_32));
      } catch {
        // ignore
      }
      setDraftRestored(false);
      setBoundSession(secret, res.identity, res.session_token);
      setMyEntry(res.entry);
      setSubmitReset((n) => n + 1);
      setSaveMsg({
        ok: true,
        text: cardSaved
          ? '作品已保存！截稿前可随时重新上传修改。'
          : '作品已保存！请务必点击上方「下载凭证卡 PNG」，截稿前可随时修改。',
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

  const isLocked = phase === 'VOTING' || phase === 'ARCHIVED';
  const needCardConfirm = !myEntry && !cardSaved;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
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

      {/* 未登录：直接用图案密钥进入投稿（无需绑群） */}
      {!identity && (
        <section className="rounded-2xl border border-border bg-surface-elevated p-5 sm:p-6 space-y-5">
          <div className="inline-flex rounded-xl border border-border bg-surface-soft p-1 text-sm">
            <button
              type="button"
              onClick={() => {
                setAuthTab('new');
                setAuthError('');
                setAuthReset((n) => n + 1);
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
                setAuthReset((n) => n + 1);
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

          <SecretInputBox
            key={authTab}
            value={draftSecret}
            onChange={(val) => setDraftSecret(val)}
            defaultMode={authTab === 'new' ? 'draw' : 'png'}
            allowGenerate={authTab === 'new'}
            onPngLoaded={(meta) => {
              if (authTab === 'unlock' && (!siteKey || authToken)) {
                void handleUnlock(meta.secret);
              }
            }}
          />

          {authTab === 'new' && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              图案密钥是你的唯一凭证，丢失后无法找回。点击「进入投稿」后即可生成并下载防丢凭证卡 PNG。
            </div>
          )}

          {authError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4">
            <TurnstileWidget
              siteKey={siteKey}
              onToken={setAuthToken}
              resetSignal={authReset}
            />
            {authTab === 'new' ? (
              <button
                type="button"
                disabled={authBusy || !parsedDraft.ok}
                onClick={handleEnterWorkspace}
                className="ml-auto inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-45 transition-colors"
              >
                {authBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                进入投稿
              </button>
            ) : (
              <button
                type="button"
                disabled={authBusy || !parsedDraft.ok}
                onClick={() => void handleUnlock()}
                className="ml-auto inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-45"
              >
                {authBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                登录
              </button>
            )}
          </div>
        </section>
      )}

      {/* 已进入投稿表单 */}
      {identity && (
        <>
          <section className="rounded-2xl border border-brand-border bg-surface-elevated p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold text-ink">{identity.nickname}</span>
                <span className="rounded-full border border-brand-border bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand">
                  {identity.id === 0 ? '待提交' : ROLE_LABELS[identity.role]}
                </span>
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
                  {cardSaved ? '重新下载凭证卡 PNG' : '下载凭证卡 PNG'}
                </button>
              </div>
            </div>

            {!cardSaved && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                <span>
                  请立即下载凭证卡 PNG：当前会话仅缓存在本浏览器，换设备或清缓存后只能凭凭证卡或图案密钥恢复，丢失无法找回。
                </span>
              </div>
            )}

            {cardNotice && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400">{cardNotice}</p>
            )}

            {sigilOpen && <SigilMatrix sigilHex={identity.public_sigil_32} />}
          </section>

          <form onSubmit={handleSaveEntry} className="space-y-5">
            {phase === 'PREP' && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                当前为筹备期，可先下载凭证卡并起草文档（内容自动暂存本机），开赛进入投稿期后开放提交。
              </div>
            )}
            {isLocked && (
              <div className="rounded-xl border border-border bg-surface-soft px-4 py-2.5 text-xs text-ink-muted">
                已截稿，作品当前为只读状态。
              </div>
            )}
            {!myEntry && !isLocked && (draftRestored || title || docMarkdown || spellCode) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-soft/70 px-4 py-2 text-xs text-ink-muted">
                <span>{draftRestored ? '已恢复上次未提交的本地草稿。' : '输入内容已自动暂存到本机浏览器。'}</span>
                <button
                  type="button"
                  onClick={clearLocalDraft}
                  className="inline-flex items-center gap-1 text-ink-muted hover:text-rose-500"
                >
                  <RotateCcw className="h-3 w-3" /> 清空草稿
                </button>
              </div>
            )}

            {/* 1. 作品名称 */}
            <div className="rounded-2xl border border-border bg-surface-elevated p-5 space-y-4">
              <div className="grid gap-4">
                <div>
                  <label htmlFor="entry-title" className="block text-xs font-semibold text-ink-muted mb-1">
                    作品名称 *
                  </label>
                  <input
                    id="entry-title"
                    type="text"
                    required
                    maxLength={100}
                    disabled={isLocked}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="给你的法术起个名字"
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-ink focus:border-brand focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div>
                  <label htmlFor="entry-summary" className="block text-xs font-semibold text-ink-muted mb-1">
                    一句话简介（选填）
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
            </div>

            {/* 2. 讲解文档（Markdown 文件上传 / 粘贴） */}
            <div className="rounded-2xl border border-border bg-surface-elevated p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText className="h-4.5 w-4.5 text-brand" />
                  <h2 className="text-sm font-bold text-ink">讲解文档（Markdown）*</h2>
                  {docFilename && (
                    <span className="rounded-md bg-brand-soft px-2 py-0.5 font-mono text-[11px] text-brand">
                      {docFilename}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={rules?.editor_url || 'https://hexcasting.cn/editor/'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-soft px-2.5 py-1.5 text-xs text-ink-muted hover:border-brand-border hover:text-brand"
                  >
                    打开编辑器 <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setDocPreview((v) => !v)}
                    disabled={!docMarkdown.trim()}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-40 ${
                      docPreview
                        ? 'border-brand-border bg-brand-soft text-brand'
                        : 'border-border bg-surface-soft text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" /> {docPreview ? '返回原文' : '预览渲染'}
                  </button>
                  {!isLocked && (
                    <>
                      <input
                        ref={mdFileRef}
                        type="file"
                        accept=".md,.mdx,.markdown,text/markdown"
                        hidden
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (f) await loadMarkdownFile(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => mdFileRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand hover:text-white transition-colors"
                      >
                        <Upload className="h-3.5 w-3.5" /> 上传 .md
                      </button>
                    </>
                  )}
                </div>
              </div>

              {docPreview ? (
                <div className="min-h-[220px] rounded-xl border border-border bg-surface/50 p-5">
                  <HexMarkdownPreview markdown={docMarkdown} />
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    if (isLocked) return;
                    e.preventDefault();
                    setDocDragOver(true);
                  }}
                  onDragLeave={() => setDocDragOver(false)}
                  onDrop={async (e) => {
                    if (isLocked) return;
                    e.preventDefault();
                    setDocDragOver(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) await loadMarkdownFile(f);
                  }}
                  className={`rounded-xl transition-all ${
                    docDragOver ? 'ring-2 ring-brand ring-offset-2' : ''
                  }`}
                >
                  <textarea
                    rows={10}
                    required
                    disabled={isLocked}
                    value={docMarkdown}
                    onChange={(e) => setDocMarkdown(e.target.value)}
                    placeholder="直接拖入 .md 文件，或粘贴从 hexcasting.cn/editor 导出的 Markdown 文档内容…"
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 font-mono text-xs leading-relaxed text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none disabled:opacity-60"
                  />
                </div>
              )}

              <div
                className={`text-right font-mono text-[11px] tabular-nums ${
                  docMarkdown.length > MAX_DOC_CHARS ? 'text-rose-500 font-semibold' : 'text-ink-faint'
                }`}
              >
                {docMarkdown.length.toLocaleString()} / {MAX_DOC_CHARS.toLocaleString()}
              </div>
            </div>

            {/* 3. 法术文件（.txt / .hexparse） */}
            <div className="rounded-2xl border border-border bg-surface-elevated p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-4.5 w-4.5 text-brand" />
                  <h2 className="text-sm font-bold text-ink">法术文件（.txt / .hexparse）</h2>
                  {spellFilename && (
                    <span className="rounded-md bg-brand-soft px-2 py-0.5 font-mono text-[11px] text-brand">
                      {spellFilename}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSpellPreview((v) => !v)}
                    disabled={!spellCode.trim()}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-40 ${
                      spellPreview
                        ? 'border-brand-border bg-brand-soft text-brand'
                        : 'border-border bg-surface-soft text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" /> {spellPreview ? '查看源码' : '预览图案'}
                  </button>
                  {!isLocked && (
                    <>
                      <input
                        ref={spellFileRef}
                        type="file"
                        accept=".txt,.hexparse,.hex,text/plain"
                        hidden
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (f) await loadSpellFile(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => spellFileRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand hover:text-white transition-colors"
                      >
                        <Upload className="h-3.5 w-3.5" /> 上传 .txt / .hexparse
                      </button>
                    </>
                  )}
                </div>
              </div>

              {spellPreview ? (
                <div className="rounded-xl border border-border bg-surface/50 p-4">
                  <HexMarkdownPreview markdown={`\`\`\`hex\n${spellCode}\n\`\`\``} />
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    if (isLocked) return;
                    e.preventDefault();
                    setSpellDragOver(true);
                  }}
                  onDragLeave={() => setSpellDragOver(false)}
                  onDrop={async (e) => {
                    if (isLocked) return;
                    e.preventDefault();
                    setSpellDragOver(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) await loadSpellFile(f);
                  }}
                  className={`rounded-xl transition-all ${
                    spellDragOver ? 'ring-2 ring-brand ring-offset-2' : ''
                  }`}
                >
                  <textarea
                    rows={6}
                    disabled={isLocked}
                    value={spellCode}
                    onChange={(e) => setSpellCode(e.target.value)}
                    placeholder="拖入 .txt 或 .hexparse 法术文件，或直接粘贴 HexParse 源码…"
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 font-mono text-xs leading-relaxed text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none disabled:opacity-60"
                  />
                </div>
              )}

              <div
                className={`text-right font-mono text-[11px] tabular-nums ${
                  spellCode.length > MAX_DOC_CHARS ? 'text-rose-500 font-semibold' : 'text-ink-faint'
                }`}
              >
                {spellCode.length.toLocaleString()} / {MAX_DOC_CHARS.toLocaleString()}
              </div>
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
              <div className="space-y-4">
                {needCardConfirm && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-sm text-amber-900 dark:text-amber-200">
                    <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-[240px]">
                      <input
                        type="checkbox"
                        checked={acknowledged}
                        onChange={(e) => setAcknowledged(e.target.checked)}
                        className="mt-1 h-4 w-4 rounded accent-brand"
                      />
                      <span>
                        我已下载凭证卡或记录图案密钥，知晓丢失后无法找回且主办方有合法理由不发奖品
                      </span>
                    </label>
                    <button
                      type="button"
                      disabled={cardBusy}
                      onClick={handleDownloadCard}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-surface-elevated px-3 py-1.5 text-xs font-semibold text-ink hover:border-brand-border"
                    >
                      <Download className="h-3.5 w-3.5" /> 下载凭证卡 PNG
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <TurnstileWidget
                    siteKey={siteKey}
                    onToken={setSubmitToken}
                    resetSignal={submitReset}
                  />
                  <button
                    type="submit"
                    disabled={saving || (needCardConfirm && !acknowledged)}
                    className="ml-auto inline-flex items-center gap-2 rounded-xl bg-brand px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {myEntry ? '更新作品' : '提交作品'}
                  </button>
                </div>
              </div>
            )}
          </form>
        </>
      )}
    </div>
  );
}
