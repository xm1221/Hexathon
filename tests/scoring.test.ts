import { describe, expect, it } from 'vitest';
import { ContestRulesSchema } from '../src/shared/types';
import { computeAllEntryScores, trimmedMean } from '../src/shared/scoring';

describe('scoring engine', () => {
  it('applies trimmed mean only when vote count >= 5', () => {
    const r4 = trimmedMean([1, 8, 8, 10]);
    expect(r4.trimmed).toBe(false);
    expect(r4.avg).toBeCloseTo(6.75, 5);

    const r5 = trimmedMean([1, 8, 8, 8, 10]);
    expect(r5.trimmed).toBe(true);
    expect(r5.avg).toBeCloseTo(8.0, 5);
  });

  it('computes role-grouped trimmed weighted totals and supports contestant review threshold', () => {
    const rules = ContestRulesSchema.parse({
      role_weights: { judge: 0.5, contestant: 0.3, member: 0.2 },
      dimension_weights: { design: 0.6, doc: 0.4 },
      min_contestant_reviews: 2,
    });

    const scores = [
      // Entry 1: 1 judge (10, 10), 1 eligible contestant (self-score 8, 8), 1 ineligible contestant (2, 2), 5 members (1, 8, 8, 8, 10 -> trimmed 8)
      { entry_id: 1, identity_id: 100, voter_role: 'judge' as const, design_score: 10, doc_score: 10 },
      { entry_id: 1, identity_id: 101, voter_role: 'contestant' as const, design_score: 8, doc_score: 8 },
      { entry_id: 2, identity_id: 101, voter_role: 'contestant' as const, design_score: 7, doc_score: 7 },
      // identity 102 only reviewed 1 entry -> excluded when min_contestant_reviews = 2
      { entry_id: 1, identity_id: 102, voter_role: 'contestant' as const, design_score: 2, doc_score: 2 },
      { entry_id: 1, identity_id: 201, voter_role: 'member' as const, design_score: 1, doc_score: 1 },
      { entry_id: 1, identity_id: 202, voter_role: 'member' as const, design_score: 8, doc_score: 8 },
      { entry_id: 1, identity_id: 203, voter_role: 'member' as const, design_score: 8, doc_score: 8 },
      { entry_id: 1, identity_id: 204, voter_role: 'member' as const, design_score: 8, doc_score: 8 },
      { entry_id: 1, identity_id: 205, voter_role: 'member' as const, design_score: 10, doc_score: 10 },
    ];

    const map = computeAllEntryScores([1, 2], scores, rules);
    const e1 = map.get(1)!;
    const e2 = map.get(2)!;

    expect(e1.rank).toBe(1);
    expect(e2.rank).toBe(2);
    expect(e1.groups.judge.combined_avg).toBe(10);
    expect(e1.groups.contestant.count).toBe(1); // identity 102 filtered out
    expect(e1.groups.contestant.combined_avg).toBe(8);
    expect(e1.groups.member.trimmed).toBe(true);
    expect(e1.groups.member.combined_avg).toBe(8);
    // 10 * 0.5 + 8 * 0.3 + 8 * 0.2 = 5 + 2.4 + 1.6 = 9.0
    expect(e1.final_score).toBe(9);
    // Entry 2 only has contestant score 7 -> normalized across active weight = 7.0
    expect(e2.final_score).toBe(7);
  });
});
