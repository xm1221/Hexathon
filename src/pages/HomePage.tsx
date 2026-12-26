import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  CalendarClock,
  CheckCircle2,
} from 'lucide-react';
import {
  CONTEST_PHASES,
  DEFAULT_HOME_MARKDOWN,
  PHASE_LABELS,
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
    if (phase === 'PREP') return { to: '/submit', label: '准备投稿' };
    if (phase === 'SUBMISSION') return { to: '/submit', label: '立即投稿' };
    if (phase === 'VOTING') return { to: '/entries', label: '进入广场评议' };
    return { to: '/entries', label: '查看榜单' };
  })();

  const activePhaseIdx = CONTEST_PHASES.indexOf(phase);
  const homeMarkdown = rules?.rules_markdown?.trim() || DEFAULT_HOME_MARKDOWN;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10 space-y-6">
      {/* 动态赛况顶栏：倒计时 + 统计 + 快捷入口 + 阶段条 */}
      <section className="sigil-slate-bg rounded-2xl border border-white/10 p-5 sm:p-6 text-slate-100 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-2 text-xs text-slate-300">
              <CalendarClock className="h-4 w-4 text-sky-400" />
              <span>{targetMeta.title}</span>
              <span className="text-slate-500">·</span>
              <span className="tabular-nums text-slate-400">
                已投稿 <strong className="text-white">{stats?.entries ?? 0}</strong> 篇
              </span>
            </div>

            {countdown && !countdown.ended ? (
              <div className="flex items-baseline gap-2.5 tabular-nums">
                {[
                  { v: countdown.days, u: '天' },
                  { v: countdown.hours, u: '时' },
                  { v: countdown.minutes, u: '分' },
                  { v: countdown.seconds, u: '秒' },
                ].map((cell) => (
                  <div key={cell.u} className="inline-flex items-baseline gap-1">
                    <span className="text-2xl sm:text-3xl font-extrabold text-white">
                      {String(cell.v).padStart(2, '0')}
                    </span>
                    <span className="text-xs text-slate-400">{cell.u}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-base font-bold text-emerald-300">
                {phase === 'ARCHIVED'
                  ? '已揭榜'
                  : `${PHASE_LABELS[phase]} · 已到预定时间，等待管理员切换阶段`}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to={primaryCta.to}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover transition-colors"
            >
              {primaryCta.label}
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/verify"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-slate-100 hover:bg-white/[0.12] transition-colors"
            >
              <Award className="h-4 w-4" /> 领奖核验
            </Link>
          </div>
        </div>

        {/* 4 阶段极简进度条 */}
        <div className="grid grid-cols-4 gap-2 border-t border-white/10 pt-4 text-xs">
          {CONTEST_PHASES.map((p, idx) => {
            const isCurrent = p === phase;
            const isPast = idx < activePhaseIdx;
            return (
              <div
                key={p}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 ${
                  isCurrent
                    ? 'bg-brand/25 text-white font-semibold border border-brand/50'
                    : isPast
                      ? 'text-emerald-300'
                      : 'text-slate-400'
                }`}
              >
                {isPast ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <span className="font-mono text-[11px] opacity-75">0{idx + 1}</span>
                )}
                <span className="truncate">{PHASE_LABELS[p]}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* 首页正文：完全由管理后台 Markdown 文档控制 */}
      <article className="rounded-2xl border border-border bg-surface-elevated p-6 sm:p-8">
        <HexMarkdownPreview markdown={homeMarkdown} />
      </article>
    </div>
  );
}
