import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileText,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  Shield,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { parseFrontmatterMarkdown } from '../lib/frontmatter';
import { HexMarkdownPreview } from '../components/HexMarkdownPreview';
import {
  CONTEST_PHASES,
  DEFAULT_HOME_MARKDOWN,
  PHASE_LABELS,
  REVIEW_STATUS_LABELS,
  ROLE_LABELS,
  type ContestPhase,
  type ContestRules,
  type ReviewStatus,
  type UserRole,
} from '../shared/types';
import {
  exportApprovedMarkdown,
  fetchAdminOverview,
  updateAdminConfig,
  updateEntryReview,
  updateIdentityRole,
  type AdminOverviewResponse,
  type ExportedEntryFile,
} from '../lib/api';
import { useSession } from '../lib/session';

/** 将 ISO 时间串转为 <input type="datetime-local"> 所需的本地时间格式 YYYY-MM-DDTHH:mm */
function isoToDatetimeLocal(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 将 <input type="datetime-local"> 值转为带本地时区偏移的 ISO-8601 字符串 */
function datetimeLocalToIso(val: string): string {
  if (!val) return '';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  const pad = (n: number) => String(n).padStart(2, '0');
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const tz = `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${tz}`;
}

export function AdminPage() {
  const { refreshConfig } = useSession();
  const [adminSecret, setAdminSecret] = useState('');
  const [authed, setAuthed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const [tab, setTab] = useState<'phase' | 'entries' | 'identities' | 'export'>('phase');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [editPhase, setEditPhase] = useState<ContestPhase>('PREP');
  const [editRules, setEditRules] = useState<ContestRules | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [exportedFiles, setExportedFiles] = useState<ExportedEntryFile[]>([]);
  const [exportBusy, setExportBusy] = useState(false);
  const rulesFileRef = useRef<HTMLInputElement | null>(null);
  const [rulesDragOver, setRulesDragOver] = useState(false);
  const [rulesPreview, setRulesPreview] = useState(false);

  const loadRulesMarkdownFile = async (file: File) => {
    if (!editRules) return;
    const raw = await file.text();
    const parsed = parseFrontmatterMarkdown(raw);
    setEditRules({ ...editRules, rules_markdown: parsed.body.trim() });
    showToast(`已载入规则文档「${file.name}」，点击「保存全局阶段与配置」即可发布到首页`);
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2800);
  };

  const loadOverview = async (secretToUse = adminSecret) => {
    setError('');
    setLoading(true);
    try {
      const data = await fetchAdminOverview(secretToUse);
      setOverview(data);
      setEditPhase(data.phase);
      setEditRules({
        ...data.rules,
        rules_markdown: data.rules.rules_markdown?.trim() || DEFAULT_HOME_MARKDOWN,
      });
      const notes: Record<number, string> = {};
      for (const e of data.entries) notes[e.id] = e.review_note || '';
      setReviewNotes(notes);
      setAuthed(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : '登录管理后台失败');
      setAuthed(false);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!editRules) return;
    setLoading(true);
    setError('');
    try {
      await updateAdminConfig(adminSecret, { phase: editPhase, rules: editRules });
      await Promise.all([loadOverview(), refreshConfig()]);
      showToast(`已保存赛事阶段（${PHASE_LABELS[editPhase]}）与规则配置`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存配置失败');
    } finally {
      setLoading(false);
    }
  };

  const handleReviewEntry = async (entryId: number, status: ReviewStatus) => {
    try {
      await updateEntryReview(adminSecret, entryId, {
        review_status: status,
        review_note: reviewNotes[entryId] || '',
      });
      await Promise.all([loadOverview(), refreshConfig()]);
      showToast(`作品 #${entryId} 已标记为「${REVIEW_STATUS_LABELS[status]}」`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '更新审核状态失败');
    }
  };

  const handleChangeRole = async (identityId: number, role: UserRole) => {
    try {
      await updateIdentityRole(adminSecret, identityId, role);
      await loadOverview();
      showToast(`身份 #${identityId} 已更新为「${ROLE_LABELS[role]}」`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '更新角色失败');
    }
  };

  const handleExport = async () => {
    setExportBusy(true);
    setError('');
    try {
      const res = await exportApprovedMarkdown(adminSecret);
      setExportedFiles(res.files);
      showToast(`已生成 ${res.count} 篇标准 hexcasting.cn Markdown 文件`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '导出失败');
    } finally {
      setExportBusy(false);
    }
  };

  const downloadFile = (filename: string, content: string, mime = 'text/markdown;charset=utf-8') => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadBundleJson = () => {
    const payload = {
      edition: overview?.rules.edition,
      exported_at: new Date().toISOString(),
      files: exportedFiles,
    };
    downloadFile(
      `hexathon-archive-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8',
    );
  };

  if (!authed) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="rounded-2xl border border-border bg-surface-elevated p-6 space-y-5 shadow-xs">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <Shield className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-lg font-bold text-ink">管理面板</h1>
              <p className="text-xs text-ink-muted">输入管理密钥登录</p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadOverview();
            }}
            className="space-y-4"
          >
            <input
              type="password"
              required
              value={adminSecret}
              onChange={(e) => setAdminSecret(e.target.value)}
              placeholder="输入 ADMIN_SECRET"
              className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:outline-none"
            />
            {error && (
              <p className="text-xs text-rose-500 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> {error}
              </p>
            )}
            <button
              type="submit"
              disabled={loading || !adminSecret.trim()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-45"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              进入管理后台
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">Hexathon 轻量管理面板</h1>
          <p className="text-xs text-ink-muted mt-0.5">
            当前阶段：<strong className="text-brand">{PHASE_LABELS[overview?.phase ?? 'PREP']}</strong> · 绑定人数{' '}
            {overview?.identities.length ?? 0} · 作品数 {overview?.entries.length ?? 0}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-ink hover:border-brand-border"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> 刷新数据
        </button>
      </div>

      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {(
          [
            { k: 'phase', label: '阶段切换与规则口径' },
            { k: 'entries', label: `作品管理 (${overview?.entries.length ?? 0})` },
            { k: 'identities', label: `特邀评委与身份 (${overview?.identities.length ?? 0})` },
            { k: 'export', label: '归档 Markdown 导出' },
          ] as const
        ).map((t) => (
          <button
            key={t.k}
            type="button"
            onClick={() => setTab(t.k)}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              tab === t.k
                ? 'bg-brand text-white'
                : 'border border-border bg-surface-elevated text-ink-muted hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 1: 阶段与规则 */}
      {tab === 'phase' && editRules && (
        <div className="rounded-2xl border border-border bg-surface-elevated p-6 space-y-6">
          <div className="space-y-2.5">
            <h2 className="text-base font-bold text-ink">当前赛事阶段</h2>
            <div className="grid gap-3 sm:grid-cols-4">
              {CONTEST_PHASES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setEditPhase(p)}
                  className={`rounded-xl border p-3.5 text-left transition-colors ${
                    editPhase === p
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-border bg-surface hover:border-brand-border'
                  }`}
                >
                  <div className="text-xs font-mono opacity-75">{p}</div>
                  <div className="mt-1 text-sm font-bold">{PHASE_LABELS[p]}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3 pt-4 border-t border-border">
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">
                开始投稿时间（筹备期倒计时）
              </label>
              <input
                type="datetime-local"
                value={isoToDatetimeLocal(editRules.submission_start)}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    submission_start: datetimeLocalToIso(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">
                截稿时间（投稿期倒计时）
              </label>
              <input
                type="datetime-local"
                value={isoToDatetimeLocal(editRules.submission_end)}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    submission_end: datetimeLocalToIso(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">
                评议结束时间（评议期倒计时）
              </label>
              <input
                type="datetime-local"
                value={isoToDatetimeLocal(editRules.voting_end)}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    voting_end: datetimeLocalToIso(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 pt-4 border-t border-border">
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">赛事期数</label>
              <input
                type="text"
                value={editRules.edition}
                onChange={(e) => setEditRules({ ...editRules, edition: e.target.value })}
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">赛事主题</label>
              <input
                type="text"
                value={editRules.theme}
                onChange={(e) => setEditRules({ ...editRules, theme: e.target.value })}
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">绑定指令前缀</label>
              <input
                type="text"
                value={editRules.bot_mention_hint}
                onChange={(e) => setEditRules({ ...editRules, bot_mention_hint: e.target.value })}
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm font-mono text-ink"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">特邀评委权重</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={editRules.role_weights.judge}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    role_weights: { ...editRules.role_weights, judge: Number(e.target.value) },
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">参赛选手权重</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={editRules.role_weights.contestant}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    role_weights: { ...editRules.role_weights, contestant: Number(e.target.value) },
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">普通群友权重</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={editRules.role_weights.member}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    role_weights: { ...editRules.role_weights, member: Number(e.target.value) },
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">法术设计维度权重</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={editRules.dimension_weights.design}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    dimension_weights: {
                      ...editRules.dimension_weights,
                      design: Number(e.target.value),
                    },
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">文档可读性维度权重</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={editRules.dimension_weights.doc}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    dimension_weights: { ...editRules.dimension_weights, doc: Number(e.target.value) },
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">选手互评门槛（0=不启用）</label>
              <input
                type="number"
                min="0"
                max="50"
                value={editRules.min_contestant_reviews}
                onChange={(e) =>
                  setEditRules({
                    ...editRules,
                    min_contestant_reviews: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={editRules.allow_rebind_before_deadline}
              onChange={(e) =>
                setEditRules({ ...editRules, allow_rebind_before_deadline: e.target.checked })
              }
              className="h-4 w-4 accent-brand"
            />
            允许同一 QQ 在截稿前覆盖换绑并作废旧私钥（默认关闭，严格执行一人一凭证）
          </label>

          {/* 比赛规则与说明 Markdown 上传与编辑 */}
          <div className="pt-5 border-t border-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-ink flex items-center gap-1.5">
                  <FileText className="h-4 w-4 text-brand" /> 首页内容与比赛规则（Markdown）
                </h3>
                <p className="text-xs text-ink-muted mt-0.5">
                  首页正文完全由这份 Markdown 控制，支持上传/拖放 .md 文件及原生咒法图案渲染。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={rulesFileRef}
                  type="file"
                  accept=".md,.mdx,.txt,text/markdown"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) await loadRulesMarkdownFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => setRulesPreview((v) => !v)}
                  disabled={!editRules.rules_markdown}
                  className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${
                    rulesPreview
                      ? 'border-brand-border bg-brand-soft text-brand'
                      : 'border-border bg-surface-soft text-ink-muted hover:text-ink'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" /> {rulesPreview ? '返回编辑' : '预览效果'}
                </button>
                <button
                  type="button"
                  onClick={() => rulesFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand-border bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand hover:opacity-90"
                >
                  <Upload className="h-3.5 w-3.5" /> 上传 .md 文档
                </button>
                {editRules.rules_markdown && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        downloadFile('hexathon-rules.md', editRules.rules_markdown)
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface-soft px-3 py-1.5 text-xs font-medium text-ink"
                    >
                      <Download className="h-3.5 w-3.5" /> 导出 .md
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditRules({ ...editRules, rules_markdown: DEFAULT_HOME_MARKDOWN })
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface-soft px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> 重置模板
                    </button>
                  </>
                )}
              </div>
            </div>

            {rulesPreview ? (
              <div className="min-h-[240px] rounded-xl border border-border bg-surface/50 p-5">
                <HexMarkdownPreview markdown={editRules.rules_markdown || ''} />
              </div>
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setRulesDragOver(true);
                }}
                onDragLeave={() => setRulesDragOver(false)}
                onDrop={async (e) => {
                  e.preventDefault();
                  setRulesDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) await loadRulesMarkdownFile(f);
                }}
                className={`rounded-xl transition-all ${
                  rulesDragOver ? 'ring-2 ring-brand ring-offset-2' : ''
                }`}
              >
                <textarea
                  rows={10}
                  value={editRules.rules_markdown || ''}
                  onChange={(e) => setEditRules({ ...editRules, rules_markdown: e.target.value })}
                  placeholder="直接拖入 .md 规则文件或在此粘贴 Markdown 内容（留空则首页显示默认规则卡片）…"
                  className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 font-mono text-xs leading-relaxed text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2 border-t border-border">
            <button
              type="button"
              disabled={loading}
              onClick={handleSaveConfig}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover"
            >
              <Save className="h-4 w-4" /> 保存全局阶段与配置
            </button>
          </div>
        </div>
      )}

      {/* Tab 2: 作品与附属核验 */}
      {tab === 'entries' && overview && (
        <div className="space-y-4">
          {overview.entries.length === 0 ? (
            <div className="rounded-2xl border border-border bg-surface-elevated p-8 text-center text-sm text-ink-muted">
              暂无参赛作品。
            </div>
          ) : (
            overview.entries.map((entry) => (
              <div
                key={entry.id}
                className="rounded-2xl border border-border bg-surface-elevated p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-ink-faint">#{entry.id}</span>
                      <a
                        href={`/entries/${entry.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-base font-bold text-ink hover:text-brand inline-flex items-center gap-1"
                      >
                        {entry.title} <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                      <span className="rounded-full border border-border bg-surface-soft px-2 py-0.5 text-xs text-ink-muted">
                        {REVIEW_STATUS_LABELS[entry.review_status]}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-ink-muted">
                      作者：{entry.author_nickname} · 评议 {entry.review_count} 票
                      {entry.score_breakdown?.final_score != null && (
                        <> · 当前加权分 <strong className="text-brand">{entry.score_breakdown.final_score.toFixed(2)}</strong></>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={reviewNotes[entry.id] ?? ''}
                    onChange={(e) =>
                      setReviewNotes((prev) => ({ ...prev, [entry.id]: e.target.value }))
                    }
                    placeholder="审核备注（如：Hexal 0.2.19 发布于截止日前，合规）"
                    className="flex-1 min-w-[220px] rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={() => void handleReviewEntry(entry.id, 'approved')}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    标记通过
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleReviewEntry(entry.id, 'pending')}
                    className="rounded-lg border border-border bg-surface-soft px-3 py-1.5 text-xs font-medium text-ink"
                  >
                    待核验
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleReviewEntry(entry.id, 'rejected_addon_timeout')}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    附属超时退回
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 3: 身份与特邀评委打标 */}
      {tab === 'identities' && overview && (
        <div className="rounded-2xl border border-border bg-surface-elevated p-5 overflow-x-auto">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
            <Users className="h-4 w-4 text-brand" /> 已绑定身份列表（可一键授予/撤销特邀评委）
          </div>
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-border text-ink-muted">
                <th className="py-2 pr-3">ID</th>
                <th className="py-2 pr-3">昵称</th>
                <th className="py-2 pr-3">公开印记前缀</th>
                <th className="py-2 pr-3">已评议数</th>
                <th className="py-2 pr-3">当前角色</th>
                <th className="py-2">角色切换</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {overview.identities.map((idRow) => (
                <tr key={idRow.id}>
                  <td className="py-2.5 pr-3 font-mono text-ink-faint">#{idRow.id}</td>
                  <td className="py-2.5 pr-3 font-semibold text-ink">
                    {idRow.nickname}
                    <span
                      className={`ml-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        idRow.qq_bound
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'bg-surface-soft text-ink-faint'
                      }`}
                    >
                      {idRow.qq_bound ? '已绑 QQ' : '未绑 QQ'}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-ink-muted">
                    {idRow.public_sigil_32.slice(0, 16)}…
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums">{idRow.reviews_given}</td>
                  <td className="py-2.5 pr-3 font-semibold text-brand">{ROLE_LABELS[idRow.role]}</td>
                  <td className="py-2.5">
                    <div className="inline-flex gap-1.5">
                      {(['member', 'contestant', 'judge'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          disabled={idRow.role === r}
                          onClick={() => void handleChangeRole(idRow.id, r)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            idRow.role === r
                              ? 'bg-brand-soft text-brand cursor-default'
                              : 'border border-border bg-surface hover:border-brand-border text-ink-muted hover:text-ink'
                          }`}
                        >
                          {ROLE_LABELS[r]}
                        </button>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 4: 归档导出标准 Markdown 包 */}
      {tab === 'export' && (
        <div className="rounded-2xl border border-border bg-surface-elevated p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-ink flex items-center gap-2">
                <FileArchive className="h-4.5 w-4.5 text-brand" /> 导出标准 hexcasting.cn Markdown 归档包
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                自动生成包含 Frontmatter（title / author / date / description / hexathon_rank / public_sigil_32）的 .md 文件，可直接提 PR 合入 <code className="font-mono">hexcasting.cn/src/content/posts/</code>。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={exportBusy}
                onClick={handleExport}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
              >
                {exportBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileArchive className="h-3.5 w-3.5" />}
                生成归档包
              </button>
              {exportedFiles.length > 0 && (
                <button
                  type="button"
                  onClick={downloadBundleJson}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand-border bg-brand-soft px-4 py-2 text-xs font-semibold text-brand"
                >
                  <Download className="h-3.5 w-3.5" /> 一键下载全部打包 JSON
                </button>
              )}
            </div>
          </div>

          {exportedFiles.length > 0 && (
            <div className="divide-y divide-border rounded-xl border border-border">
              {exportedFiles.map((f) => (
                <div key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div>
                    <div className="font-semibold text-ink">
                      {f.rank > 0 && <span className="text-brand mr-1.5">#{f.rank}</span>}
                      {f.title}
                    </div>
                    <div className="text-ink-muted font-mono mt-0.5">
                      {f.filename} · 作者：{f.author}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadFile(f.filename, f.content)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-soft px-3 py-1.5 font-medium text-ink hover:border-brand-border hover:text-brand"
                  >
                    <Download className="h-3.5 w-3.5" /> 下载 .md
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
