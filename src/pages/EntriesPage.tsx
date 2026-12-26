import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  Loader2,
  MessageSquare,
  Search,
} from 'lucide-react';
import {
  REVIEW_STATUS_LABELS,
  type ContestPhase,
  type PublicEntrySummary,
} from '../shared/types';
import { fetchEntries } from '../lib/api';
import { useSession } from '../lib/session';
import { SigilMatrix } from '../components/SigilMatrix';

export function EntriesPage() {
  const { secret, sessionToken, config } = useSession();
  const [q, setQ] = useState('');
  const [phase, setPhase] = useState<ContestPhase>(config?.phase ?? 'PREP');
  const [entries, setEntries] = useState<PublicEntrySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const timer = setTimeout(() => {
      fetchEntries(
        { q: q.trim() },
        sessionToken || secret ? { sessionToken, secret } : undefined,
      )
        .then((res) => {
          if (!alive) return;
          setPhase(res.phase);
          setEntries(res.entries);
          setHasLoaded(true);
        })
        .catch((e) => {
          if (!alive) return;
          setError(e instanceof Error ? e.message : '加载失败');
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q, secret, sessionToken]);

  const subtitle =
    phase === 'SUBMISSION'
      ? '截稿后统一公开正文'
      : phase === 'VOTING'
        ? '评议期盲评中，点进作品可打分'
        : phase === 'ARCHIVED'
          ? '按加权总分排序'
          : `共 ${entries.length} 篇`;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">
            {phase === 'ARCHIVED' ? '获奖榜单' : '作品广场'}
          </h1>
          <p className="mt-1 text-xs text-ink-muted">{subtitle}</p>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索标题或作者"
            className="w-56 rounded-xl border border-border bg-surface-elevated pl-9 pr-8 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none"
          />
          {loading && hasLoaded && (
            <Loader2 className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-brand" />
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading && !hasLoaded ? (
        <div className="flex items-center justify-center py-20 text-ink-muted gap-2">
          <Loader2 className="h-5 w-5 animate-spin text-brand" />
          <span className="text-sm">加载中…</span>
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface-elevated p-12 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-surface-soft text-ink-muted">
            <Award className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-ink">还没有作品</p>
          {(phase === 'PREP' || phase === 'SUBMISSION') && (
            <Link
              to="/submit"
              className="inline-flex items-center rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
            >
              去投稿
            </Link>
          )}
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map((entry) => {
            const rank = entry.score_breakdown?.rank ?? 0;
            const finalScore = entry.score_breakdown?.final_score;
            return (
              <Link
                key={entry.id}
                to={`/entries/${entry.id}`}
                className="group flex flex-col justify-between rounded-2xl border border-border bg-surface-elevated p-5 transition-all hover:border-brand-border hover:shadow-md"
              >
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {phase === 'ARCHIVED' && rank > 0 && (
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                            rank === 1
                              ? 'bg-amber-400/20 text-amber-700 dark:text-amber-300 border border-amber-400/40'
                              : rank <= 3
                                ? 'bg-brand-soft text-brand border border-brand-border'
                                : 'bg-surface-soft text-ink-muted border border-border'
                          }`}
                        >
                          #{rank}
                        </span>
                      )}
                      {entry.review_status !== 'approved' && (
                        <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          {REVIEW_STATUS_LABELS[entry.review_status]}
                        </span>
                      )}
                    </div>

                    {phase === 'ARCHIVED' && finalScore != null && (
                      <span className="text-lg font-extrabold text-brand tabular-nums">
                        {finalScore.toFixed(2)}
                      </span>
                    )}
                  </div>

                  <div>
                    <h2 className="text-base font-bold text-ink group-hover:text-brand transition-colors line-clamp-2">
                      {entry.title}
                    </h2>
                    {entry.summary && (
                      <p className="mt-1 text-xs text-ink-muted line-clamp-2 leading-relaxed">
                        {entry.summary}
                      </p>
                    )}
                  </div>

                  <SigilMatrix sigilHex={entry.public_sigil_32} compact />
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3 text-xs text-ink-muted">
                  <span className="font-semibold text-ink truncate">{entry.author_nickname}</span>
                  {(phase === 'VOTING' || phase === 'ARCHIVED') && (
                    <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                      <MessageSquare className="h-3.5 w-3.5" />
                      {entry.review_count}
                    </span>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
