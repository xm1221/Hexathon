import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import {
  CONTEST_PHASES,
  PHASE_LABELS,
  type ContestPhase,
} from '../shared/types';
import { useSession } from '../lib/session';
import { HexMarkdownPreview } from '../components/HexMarkdownPreview';

function formatCountdown(targetIso: string): {
  ended: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const diff = new Date(targetIso).getTime() - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) {
    return { ended: true, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSec = Math.floor(diff / 1000);
  return {
    ended: false,
    days: Math.floor(totalSec / 86400),
    hours: Math.floor((totalSec % 86400) / 3600),
    minutes: Math.floor((totalSec % 3600) / 60),
    seconds: totalSec % 60,
  };
}

const PHASE_STEPS: Record<ContestPhase, string> = {
  PREP: '准备作品，可提前生成图案密钥',
  SUBMISSION: '无需绑群即可投稿，截稿前可修改',
  VOTING: '公开正文，绑群后参与匿名评议',
  ARCHIVED: '揭榜领奖，佳作收录至 hexcasting.cn',
};

const EDITOR_DEMO_MD = `\`\`\`hex
hexcasting:get_caster
hexcasting:entity_pos/eye
hexcasting:get_entity_look
Numerical Reflection: 4
hexcasting:mul
hexcasting:add
\`\`\`

行内图案 :pat[hexcasting:raycast] 与 Iota :iota[vec_0_64_0] 直接渲染，无需截图拼图。`;

export function HomePage() {
  const { config } = useSession();
  const [, setTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const phase = config?.phase ?? 'PREP';
  const rules = config?.rules;
  const stats = config?.stats;

  const targetMeta = (() => {
    if (!rules) return { title: '赛程倒计时', iso: '' };
    if (phase === 'PREP') return { title: '距离开赛投稿', iso: rules.submission_start };
    if (phase === 'SUBMISSION') return { title: '距离截稿', iso: rules.submission_end };
    if (phase === 'VOTING') return { title: '距离评议结束', iso: rules.voting_end };
    return { title: '本届赛事已结束', iso: '' };
  })();

  const countdown = targetMeta.iso ? formatCountdown(targetMeta.iso) : null;

  const primaryCta = (() => {
    if (phase === 'PREP') return { to: '/submit', label: '准备投稿与密钥' };
    if (phase === 'SUBMISSION') return { to: '/submit', label: '立即投稿' };
    if (phase === 'VOTING') return { to: '/entries', label: '进入广场评议' };
    return { to: '/entries', label: '查看获奖榜单' };
  })();

  const activePhaseIdx = CONTEST_PHASES.indexOf(phase);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14 space-y-12">
      {/* Hero */}
      <section className="rounded-3xl border border-border bg-surface-elevated p-6 sm:p-10 shadow-xs">
        <div className="grid gap-8 lg:grid-cols-[1.35fr_0.95fr] lg:items-center">
          <div className="space-y-5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-border bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
              <Sparkles className="h-3.5 w-3.5" />
              {rules?.edition || 'Hexathon #1'} · 主题：{rules?.theme || 'anything cool'}
            </span>

            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-ink leading-tight">
              {rules?.title || 'Hex Casting 社区法术与文档大赛'}
            </h1>

            <p className="max-w-xl text-base text-ink-muted leading-relaxed">
              用一段酷炫的咒法设计与一篇清晰易懂的讲解文档参赛。入选作品将直接收录进{' '}
              <a
                href="https://hexcasting.cn/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-brand hover:underline"
              >
                hexcasting.cn
              </a>
              ，群头衔等奖励凭凭证卡自助核验领取。
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to={primaryCta.to}
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover transition-colors"
              >
                {primaryCta.label}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/verify"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-soft px-4 py-2.5 text-sm font-medium text-ink hover:border-brand-border hover:text-brand transition-colors"
              >
                <Award className="h-4 w-4" /> 领奖核验
              </Link>
            </div>
          </div>

          {/* 倒计时与实况 */}
          <div className="sigil-slate-bg rounded-2xl border border-white/10 p-6 text-slate-100 space-y-5">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <CalendarClock className="h-4 w-4 text-sky-400" />
                {targetMeta.title}
              </span>
              <span className="font-mono text-slate-400">UTC+8</span>
            </div>

            {countdown && !countdown.ended ? (
              <div className="grid grid-cols-4 gap-2 text-center tabular-nums">
                {[
                  { v: countdown.days, u: '天' },
                  { v: countdown.hours, u: '时' },
                  { v: countdown.minutes, u: '分' },
                  { v: countdown.seconds, u: '秒' },
                ].map((cell) => (
                  <div key={cell.u} className="rounded-xl bg-white/[0.06] py-3 px-2 border border-white/10">
                    <div className="text-2xl font-bold text-white">
                      {String(cell.v).padStart(2, '0')}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{cell.u}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl bg-white/[0.06] px-4 py-4 text-center text-sm font-semibold text-emerald-300 border border-white/10">
                {phase === 'ARCHIVED' ? '已揭榜 · 前往广场查看榜单' : '等待切换下一阶段'}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/10 text-xs tabular-nums">
              <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
                <div className="text-slate-400">已绑定</div>
                <div className="mt-0.5 text-lg font-bold text-white">{stats?.identities ?? 0}</div>
              </div>
              <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
                <div className="text-slate-400">已投稿</div>
                <div className="mt-0.5 text-lg font-bold text-white">{stats?.entries ?? 0}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4 阶段进程 */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {CONTEST_PHASES.map((p, idx) => {
          const isCurrent = p === phase;
          const isPast = idx < activePhaseIdx;
          return (
            <div
              key={p}
              className={`rounded-2xl border p-4 transition-colors ${
                isCurrent ? 'border-brand bg-brand-soft/50' : 'border-border bg-surface-elevated'
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className={isCurrent ? 'font-bold text-brand' : 'font-medium text-ink-faint'}>
                  0{idx + 1} · {PHASE_LABELS[p]}
                </span>
                {isPast && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                {isCurrent && (
                  <span className="h-2 w-2 rounded-full bg-brand" aria-label="当前阶段" />
                )}
              </div>
              <p className="mt-2 text-xs text-ink-muted leading-relaxed">{PHASE_STEPS[p]}</p>
            </div>
          );
        })}
      </section>

      {/* 参赛与评分规则（后台上传自定义 Markdown 时优先渲染） */}
      {rules?.rules_markdown?.trim() ? (
        <section className="rounded-2xl border border-border bg-surface-elevated p-6 sm:p-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <h2 className="text-lg font-bold text-ink">赛事规则与说明</h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted tabular-nums">
              <span className="rounded-full border border-border bg-surface-soft px-2.5 py-0.5">
                评委 {Math.round((rules.role_weights.judge ?? 0.5) * 100)}%
              </span>
              <span className="rounded-full border border-border bg-surface-soft px-2.5 py-0.5">
                选手 {Math.round((rules.role_weights.contestant ?? 0.3) * 100)}%
              </span>
              <span className="rounded-full border border-border bg-surface-soft px-2.5 py-0.5">
                群友 {Math.round((rules.role_weights.member ?? 0.2) * 100)}%
              </span>
            </div>
          </div>
          <HexMarkdownPreview markdown={rules.rules_markdown} />
        </section>
      ) : (
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-border bg-surface-elevated p-6 space-y-4">
            <h2 className="text-base font-bold text-ink">参赛方式</h2>
            <ol className="space-y-2.5 text-sm text-ink-muted list-decimal pl-5 leading-relaxed">
              <li>
                在 <Link to="/submit" className="text-brand font-medium hover:underline">投稿页</Link> 手绘或随机生成 <strong className="text-ink">8 个及以上图案</strong> 作为图案密钥，<strong className="text-ink">无需绑群即可直接投稿</strong>并下载凭证卡 PNG。
              </li>
              <li>
                参与评议打分时，在咒法学主群发送 <code className="rounded bg-surface-soft px-1.5 py-0.5 font-mono text-xs text-ink">{rules?.bot_mention_hint || '@小羊毛团 /绑定'} &lt;绑定码&gt;</code> 完成一次 QQ 群绑定即可。
              </li>
              <li>
                投稿时需填写运行环境（纯原版或附属版本与链接）。附属模组须发布于 <strong className="text-ink">{rules?.addon_cutoff_date || '2026-12-31'}</strong> 及之前。
              </li>
              <li>
                群内可使用 <code className="font-mono text-xs text-ink">/比赛</code>、<code className="font-mono text-xs text-ink">/随机作品</code>、<code className="font-mono text-xs text-ink">/榜单</code> 查询赛况。
              </li>
            </ol>
          </div>

          <div className="rounded-2xl border border-border bg-surface-elevated p-6 space-y-4">
            <h2 className="text-base font-bold text-ink">评议与计分</h2>
            <div className="grid grid-cols-3 gap-3 text-center tabular-nums">
              <div className="rounded-xl border border-border bg-surface-soft/70 py-2.5 px-2">
                <div className="text-xs text-ink-muted">特邀评委</div>
                <div className="mt-0.5 text-lg font-bold text-brand">
                  {Math.round((rules?.role_weights.judge ?? 0.5) * 100)}%
                </div>
              </div>
              <div className="rounded-xl border border-border bg-surface-soft/70 py-2.5 px-2">
                <div className="text-xs text-ink-muted">参赛选手</div>
                <div className="mt-0.5 text-lg font-bold text-ink">
                  {Math.round((rules?.role_weights.contestant ?? 0.3) * 100)}%
                </div>
              </div>
              <div className="rounded-xl border border-border bg-surface-soft/70 py-2.5 px-2">
                <div className="text-xs text-ink-muted">社区群友</div>
                <div className="mt-0.5 text-lg font-bold text-ink">
                  {Math.round((rules?.role_weights.member ?? 0.2) * 100)}%
                </div>
              </div>
            </div>

            <ul className="space-y-2 text-sm text-ink-muted list-disc pl-5 leading-relaxed">
              <li>
                法术设计 {Math.round((rules?.dimension_weights.design ?? 0.6) * 100)}% + 文档可读性 {Math.round((rules?.dimension_weights.doc ?? 0.4) * 100)}%（1–10 分，允许自评）。
              </li>
              <li>同组满 5 票自动去掉一个最高分和最低分，评议期隐藏实时分数。</li>
              {(rules?.min_contestant_reviews ?? 0) > 0 && (
                <li>选手需至少评议 {rules?.min_contestant_reviews} 篇作品，评分方计入统计。</li>
              )}
            </ul>
          </div>
        </section>
      )}

      {/* 编辑器渲染示例 */}
      <section className="rounded-2xl border border-border bg-surface-elevated p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">支持原生咒法排版</h2>
          <a
            href={rules?.editor_url || 'https://hexcasting.cn/editor/'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
          >
            前往 hexcasting.cn/editor 试写 <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
        <div className="rounded-xl border border-border bg-surface/60 p-4">
          <HexMarkdownPreview markdown={EDITOR_DEMO_MD} />
        </div>
      </section>
    </div>
  );
}
