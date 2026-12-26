import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Scale,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  CONTEST_PHASES,
  PHASE_LABELS,
  type ContestPhase,
} from '../shared/types';
import { useSession } from '../lib/session';
import { HexMarkdownPreview } from '../components/HexMarkdownPreview';

function formatCountdown(targetIso: string): {
  label: string;
  ended: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const diff = new Date(targetIso).getTime() - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) {
    return { label: '已截止', ended: true, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return {
    label: `${days}天 ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`,
    ended: false,
    days,
    hours,
    minutes,
    seconds,
  };
}

const PHASE_DESCRIPTIONS: Record<ContestPhase, string> = {
  PREP: '公示规则、权重与附属截止日，开放提前生成图案私钥并绑定 QQ 群身份。',
  SUBMISSION: '开放投稿与改稿，强制登记运行环境清单；正文默认隐藏以防抄袭。',
  VOTING: '锁定稿件并统一公开正文，三类角色盲评双维度打分（允许选手自评）。',
  ARCHIVED: '冻结评分并揭榜公示明细，开放 /verify 核验领头衔，入选作品合入 hexcasting.cn。',
};

const DEMO_PREVIEW_MD = `在 \`hexcasting.cn/editor/\` 或本站投稿页中，你可以直接使用原生咒法渲染语法展示法术与栈变化：

\`\`\`hex
hexcasting:get_caster
hexcasting:entity_pos/eye
hexcasting:get_entity_look
Numerical Reflection: 4
hexcasting:mul
hexcasting:add
\`\`\`

也支持行内图案 :pat[hexcasting:raycast] 与便携 Iota :iota[vec_0_64_0] —— **投稿预览与赛后合入 \`hexcasting.cn\` 的呈现 100% 一致**。`;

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
    if (!rules) return { title: '加载赛程中', iso: '' };
    if (phase === 'PREP') return { title: '距离投稿开启', iso: rules.submission_start };
    if (phase === 'SUBMISSION') return { title: '距离截稿锁定', iso: rules.submission_end };
    if (phase === 'VOTING') return { title: '距离评议截止', iso: rules.voting_end };
    return { title: '本届赛事已归档揭榜', iso: '' };
  })();

  const countdown = targetMeta.iso ? formatCountdown(targetMeta.iso) : null;

  const primaryCta = (() => {
    if (phase === 'PREP') return { to: '/submit', label: '提前绑定图案凭证' };
    if (phase === 'SUBMISSION') return { to: '/submit', label: '立即绑定与投稿' };
    if (phase === 'VOTING') return { to: '/entries', label: '前往作品广场盲评' };
    return { to: '/entries', label: '查看最终榜单与作品' };
  })();

  const activePhaseIdx = CONTEST_PHASES.indexOf(phase);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14 space-y-12">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-border bg-surface-elevated p-6 sm:p-10 shadow-xs">
        <div className="grid gap-8 lg:grid-cols-[1.35fr_0.95fr] lg:items-center">
          <div className="space-y-5">
            <div className="inline-flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-border bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
                <Sparkles className="h-3.5 w-3.5" />
                {rules?.edition || 'Hexathon #1'} · 主题：{rules?.theme || 'anything cool'}
              </span>
              <span className="inline-flex items-center rounded-full border border-border bg-surface-soft px-3 py-1 text-xs font-medium text-ink-muted">
                当前阶段：{PHASE_LABELS[phase]}
              </span>
            </div>

            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-ink leading-tight">
              {rules?.title || 'Hex Casting 社区法术与文档大赛'}
            </h1>

            <p className="max-w-2xl text-base text-ink-muted leading-relaxed">
              面向咒法学社区的开放命题赛事：提交你的创意法术与配套讲解文档，使用图案私钥完成无密码身份凭证绑定，赛后入选佳作将直接合入{' '}
              <a
                href="https://hexcasting.cn/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-brand hover:underline"
              >
                hexcasting.cn
              </a>
              。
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
                <Award className="h-4 w-4" /> 领奖凭证核验
              </Link>
              <a
                href={rules?.editor_url || 'https://hexcasting.cn/editor/'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-elevated px-4 py-2.5 text-sm font-medium text-ink-muted hover:text-brand transition-colors"
              >
                打开 hexcasting.cn/editor <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          {/* 倒计时与实时统计卡片 */}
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
                {phase === 'ARCHIVED' ? '赛事已揭榜 · 前往作品广场或 /verify 查看成绩' : '等待主办方切换下一阶段'}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/10 text-xs tabular-nums">
              <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
                <div className="text-slate-400">已绑定凭证</div>
                <div className="mt-0.5 text-lg font-bold text-white">{stats?.identities ?? 0}</div>
              </div>
              <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
                <div className="text-slate-400">有效投稿 / 总投稿</div>
                <div className="mt-0.5 text-lg font-bold text-white">
                  {stats?.approved_entries ?? 0}
                  <span className="text-xs font-normal text-slate-400"> / {stats?.entries ?? 0}</span>
                </div>
              </div>
            </div>

            <div className="text-[11px] text-slate-400 leading-relaxed">
              附属模组发布截止时间线：<strong className="text-slate-200">{rules?.addon_cutoff_date || '2026-12-31'}</strong>（须在此日期前公开发布，投稿时需附带版本与发布链接）。
            </div>
          </div>
        </div>
      </section>

      {/* 四阶段时间线 */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-ink">赛事全周期流转</h2>
          <span className="text-xs text-ink-muted">全局状态位实时控制全站读写权限</span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CONTEST_PHASES.map((p, idx) => {
            const isCurrent = p === phase;
            const isPast = idx < activePhaseIdx;
            return (
              <div
                key={p}
                className={`rounded-2xl border p-5 transition-colors ${
                  isCurrent
                    ? 'border-brand bg-brand-soft/60 shadow-xs'
                    : 'border-border bg-surface-elevated'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-xs font-bold uppercase tracking-wider ${
                      isCurrent ? 'text-brand' : isPast ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink-faint'
                    }`}
                  >
                    阶段 0{idx + 1} · {p}
                  </span>
                  {isPast && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                  {isCurrent && (
                    <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-semibold text-white">
                      进行中
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-base font-bold text-ink">{PHASE_LABELS[p]}</h3>
                <p className="mt-1.5 text-xs text-ink-muted leading-relaxed">{PHASE_DESCRIPTIONS[p]}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 规则与评分权重公示 */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-surface-elevated p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <KeyRound className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-ink">图案私钥凭证与 QQ 群反向绑定</h2>
              <p className="text-xs text-ink-muted">零密码、私钥永不进群、支持 PNG 凭证卡拖入登录</p>
            </div>
          </div>

          <ol className="space-y-2.5 text-sm text-ink-muted list-decimal pl-5 leading-relaxed">
            <li>
              在 <Link to="/submit" className="text-brand font-medium hover:underline">绑定与投稿页</Link> 随机生成 8–12 枚图案，或粘贴/手绘 8–32 枚去重不少于 6 枚的合法无重叠角序列。
            </li>
            <li>
              网页申请 6 位一次性短码（5 分钟有效），在指定咒法学主群发送 <code className="rounded bg-surface-soft px-1.5 py-0.5 font-mono text-xs text-ink">{rules?.bot_mention_hint || '@小羊毛团 /绑定'} &lt;短码&gt;</code> 完成绑定。
            </li>
            <li>
              服务端经 PBKDF2-SHA256（10 万次迭代）单向派生鉴权哈希与 <strong className="text-ink">8×4 公开图案阵</strong>，随后立刻丢弃私钥原文，只保存哈希。
            </li>
            <li>
              下载本地生成的<strong className="text-ink">黑底暗纹凭证卡 PNG</strong>（内嵌 <code className="font-mono text-xs">tEXt</code> 元数据）。
              {rules?.allow_rebind_before_deadline
                ? '本届允许截稿前覆盖换绑并作废旧私钥。'
                : '每人限一凭证，丢失私钥无法找回且主办方有合法理由不发奖品。'}
            </li>
          </ol>
        </div>

        <div className="rounded-2xl border border-border bg-surface-elevated p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <Scale className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-ink">三类角色评议与防偏置计分口径</h2>
              <p className="text-xs text-ink-muted">盲评机制 + 分组截尾加权 + 允许选手自评</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center tabular-nums">
            <div className="rounded-xl border border-border bg-surface-soft/70 p-3">
              <div className="text-xs text-ink-muted">特邀评委</div>
              <div className="mt-1 text-xl font-bold text-brand">
                {Math.round((rules?.role_weights.judge ?? 0.5) * 100)}%
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface-soft/70 p-3">
              <div className="text-xs text-ink-muted">参赛选手</div>
              <div className="mt-1 text-xl font-bold text-ink">
                {Math.round((rules?.role_weights.contestant ?? 0.3) * 100)}%
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface-soft/70 p-3">
              <div className="text-xs text-ink-muted">普通群友</div>
              <div className="mt-1 text-xl font-bold text-ink">
                {Math.round((rules?.role_weights.member ?? 0.2) * 100)}%
              </div>
            </div>
          </div>

          <ul className="space-y-2 text-sm text-ink-muted list-disc pl-5 leading-relaxed">
            <li>
              <strong className="text-ink">双维度打分（1–10 分）</strong>：法术设计分（权重 {Math.round((rules?.dimension_weights.design ?? 0.6) * 100)}%，考察美观、创新与完成度）+ 文档可读性分（权重 {Math.round((rules?.dimension_weights.doc ?? 0.4) * 100)}%，考察通俗易懂性）+ 选填短评。
            </li>
            <li>
              <strong className="text-ink">截尾平均</strong>：任一角色组内有效票数 ≥ 5 时，自动去掉一个最高分和一个最低分，削弱极端情绪票。
            </li>
            <li>
              <strong className="text-ink">选手自评与互评门槛</strong>：明确允许选手给自己的作品打分。
              {(rules?.min_contestant_reviews ?? 0) > 0
                ? `本届开启互评门槛：选手须至少评价满 ${rules?.min_contestant_reviews} 份作品，其评分方计入有效统计。`
                : '本届暂不强制选手最少互评篇数门槛。'}
            </li>
            <li>
              <strong className="text-ink">盲评保护</strong>：评议期间隐藏实时得分与排行榜，仅展示“已获评议数”，归档期一键揭榜公示。
            </li>
          </ul>
        </div>
      </section>

      {/* hexcasting.cn/editor 联动预览 */}
      <section className="rounded-2xl border border-border bg-surface-elevated p-6 sm:p-8 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <BookOpen className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-ink">原生复用 hexcasting.cn 咒法渲染引擎</h2>
              <p className="text-xs text-ink-muted">免图床渲染法术、行内图案、Iota 与栈推演，投稿即终稿</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <Users className="h-4 w-4 text-brand" />
            <span>群内支持 <code className="font-mono text-ink">/比赛</code> · <code className="font-mono text-ink">/随机作品</code> · <code className="font-mono text-ink">/榜单</code></span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-surface/60 p-5">
          <HexMarkdownPreview markdown={DEMO_PREVIEW_MD} />
        </div>
      </section>
    </div>
  );
}
