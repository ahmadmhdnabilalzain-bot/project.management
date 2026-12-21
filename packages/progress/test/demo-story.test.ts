import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import {
  buildTree,
  computeEffectiveWeights,
  reportedBp,
  rollUp,
  roundHalfUpDiv,
  varianceBp,
} from '../src/index.js';

const seedSchema = z.object({
  project: z.object({ progress_pct: z.number(), planned_pct: z.number() }),
  work_packages: z.array(
    z.object({
      id: z.string(),
      weight: z.number().int(),
      planned_pct: z.number().int(),
      actual_pct: z.number().int(),
    }),
  ),
});

const SEED_PATH = new URL('../../../docs/design/demo-seed/01-project.yaml', import.meta.url);
const seed = seedSchema.parse(parse(readFileSync(SEED_PATH, 'utf8')));

/** One-decimal display of a bp figure, rounded half up, as the seed states it (54.5, 60.9). */
function oneDecimalPct(bp: number): number {
  return Number(roundHalfUpDiv(BigInt(bp), 10n)) / 10;
}

describe('demo story: Larkspur Heights Tower (docs/design/demo-seed/01-project.yaml)', () => {
  const nodes = [
    { id: 'project', parentId: null, code: 'LH', sortOrder: 0 },
    ...seed.work_packages.map((wp, i) => ({
      id: wp.id,
      parentId: 'project',
      code: wp.id.toUpperCase(),
      sortOrder: i,
    })),
  ];
  const tree = buildTree(nodes);
  // The seed states weights in whole percent; the platform holds basis points.
  const weights = new Map(seed.work_packages.map((wp) => [wp.id, wp.weight * 100]));
  const { nanoByLeaf, warnings } = computeEffectiveWeights(tree, weights);

  function projectPpm(field: 'planned_pct' | 'actual_pct'): number {
    const ppmByLeaf = new Map(seed.work_packages.map((wp) => [wp.id, wp[field] * 10_000]));
    return rollUp(tree, nanoByLeaf, ppmByLeaf).byNode.get('project')?.ppm ?? Number.NaN;
  }

  it('has nine packages whose weights sum to 100', () => {
    expect(seed.work_packages).toHaveLength(9);
    expect(warnings).toEqual([]);
    expect(seed.work_packages.reduce((sum, wp) => sum + wp.weight, 0)).toBe(100);
  });

  it('reproduces 54.5% actual against 60.9% planned', () => {
    const actualPpm = projectPpm('actual_pct');
    const plannedPpm = projectPpm('planned_pct');
    // Exact arithmetic: Σ weight × pct = 5,451 and 6,085 (of 10,000).
    expect(actualPpm).toBe(545_100);
    expect(plannedPpm).toBe(608_500);
    expect(oneDecimalPct(reportedBp(actualPpm))).toBe(seed.project.progress_pct);
    expect(oneDecimalPct(reportedBp(plannedPpm))).toBe(seed.project.planned_pct);
  });

  it('is 6.34 points behind plan', () => {
    expect(varianceBp(projectPpm('actual_pct'), projectPpm('planned_pct'))).toBe(-634);
  });
});
