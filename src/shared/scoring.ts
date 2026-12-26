import type {
  ContestRules,
  EntryScoreBreakdown,
  GroupScoreSummary,
  UserRole,
} from './types';

export interface RawScoreRow {
  entry_id: number;
  identity_id: number;
  voter_role: UserRole;
  design_score: number;
  doc_score: number;
}

const ROLES: readonly UserRole[] = ['judge', 'contestant', 'member'] as const;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 截尾平均：有效票数 ≥ 5 时自动去掉一个最高分和一个最低分 */
export function trimmedMean(values: number[]): { avg: number | null; trimmed: boolean } {
  if (values.length === 0) return { avg: null, trimmed: false };
  const sorted = [...values].sort((a, b) => a - b);
  let slice = sorted;
  let trimmed = false;
  if (sorted.length >= 5) {
    slice = sorted.slice(1, sorted.length - 1);
    trimmed = true;
  }
  const sum = slice.reduce((acc, v) => acc + v, 0);
  return { avg: sum / slice.length, trimmed };
}

/**
 * 计算所有参赛作品的分组截尾加权得分与排名：
 * - 允许选手自评（不做 author === voter 过滤）
 * - 可选互评门槛：当 min_contestant_reviews > 0 时，选手至少评价满 N 份作品，其评分才计入有效统计
 * - 三类角色（judge / contestant / member）分别计算截尾均分，再按公示权重加权汇总
 */
export function computeAllEntryScores(
  entryIds: number[],
  allScores: RawScoreRow[],
  rules: ContestRules,
): Map<number, EntryScoreBreakdown> {
  // 1. 统计每位选手已评价的不重复作品数（用于可选互评门槛）
  const contestantReviewSets = new Map<number, Set<number>>();
  for (const s of allScores) {
    if (s.voter_role === 'contestant') {
      let set = contestantReviewSets.get(s.identity_id);
      if (!set) {
        set = new Set();
        contestantReviewSets.set(s.identity_id, set);
      }
      set.add(s.entry_id);
    }
  }

  const minReq = Math.max(0, rules.min_contestant_reviews || 0);
  const byEntry = new Map<number, RawScoreRow[]>();
  for (const id of entryIds) byEntry.set(id, []);
  for (const s of allScores) {
    const arr = byEntry.get(s.entry_id);
    if (arr) arr.push(s);
  }

  const designW = rules.dimension_weights.design;
  const docW = rules.dimension_weights.doc;
  const dimSum = designW + docW || 1;
  const normDesignW = designW / dimSum;
  const normDocW = docW / dimSum;

  const provisional: Array<{
    entryId: number;
    breakdown: EntryScoreBreakdown;
    judgeAvg: number;
    designVal: number;
  }> = [];

  for (const entryId of entryIds) {
    const rows = byEntry.get(entryId) || [];
    const validRows = rows.filter((r) => {
      if (r.voter_role !== 'contestant' || minReq <= 0) return true;
      return (contestantReviewSets.get(r.identity_id)?.size ?? 0) >= minReq;
    });

    const groups = {} as Record<UserRole, GroupScoreSummary>;
    let activeWeightSum = 0;
    let weightedDesign = 0;
    let weightedDoc = 0;
    let weightedCombined = 0;

    for (const role of ROLES) {
      const roleRows = validRows.filter((r) => r.voter_role === role);
      const dRes = trimmedMean(roleRows.map((r) => r.design_score));
      const docRes = trimmedMean(roleRows.map((r) => r.doc_score));
      const combined =
        dRes.avg !== null && docRes.avg !== null
          ? dRes.avg * normDesignW + docRes.avg * normDocW
          : null;

      groups[role] = {
        count: roleRows.length,
        trimmed: dRes.trimmed,
        design_avg: dRes.avg !== null ? round2(dRes.avg) : null,
        doc_avg: docRes.avg !== null ? round2(docRes.avg) : null,
        combined_avg: combined !== null ? round2(combined) : null,
      };

      const rw = rules.role_weights[role] ?? 0;
      if (combined !== null && rw > 0) {
        activeWeightSum += rw;
        weightedDesign += dRes.avg! * rw;
        weightedDoc += docRes.avg! * rw;
        weightedCombined += combined * rw;
      }
    }

    const finalScore = activeWeightSum > 0 ? round2(weightedCombined / activeWeightSum) : null;
    const designWeighted = activeWeightSum > 0 ? round2(weightedDesign / activeWeightSum) : null;
    const docWeighted = activeWeightSum > 0 ? round2(weightedDoc / activeWeightSum) : null;

    provisional.push({
      entryId,
      breakdown: {
        rank: 0,
        final_score: finalScore,
        design_weighted: designWeighted,
        doc_weighted: docWeighted,
        raw_review_count: rows.length,
        valid_review_count: validRows.length,
        groups,
      },
      judgeAvg: groups.judge.combined_avg ?? -1,
      designVal: designWeighted ?? -1,
    });
  }

  // 按总分降序排名（平分按评委均分 → 设计加权分 → 有效评议数）
  provisional.sort((a, b) => {
    const fa = a.breakdown.final_score ?? -1;
    const fb = b.breakdown.final_score ?? -1;
    if (fb !== fa) return fb - fa;
    if (b.judgeAvg !== a.judgeAvg) return b.judgeAvg - a.judgeAvg;
    if (b.designVal !== a.designVal) return b.designVal - a.designVal;
    return b.breakdown.valid_review_count - a.breakdown.valid_review_count;
  });

  const out = new Map<number, EntryScoreBreakdown>();
  let currentRank = 0;
  let lastScore: number | null = null;
  for (let i = 0; i < provisional.length; i++) {
    const item = provisional[i];
    if (item.breakdown.final_score === null) {
      item.breakdown.rank = 0;
    } else {
      if (lastScore === null || item.breakdown.final_score !== lastScore) {
        currentRank = i + 1;
        lastScore = item.breakdown.final_score;
      }
      item.breakdown.rank = currentRank;
    }
    out.set(item.entryId, item.breakdown);
  }
  return out;
}
