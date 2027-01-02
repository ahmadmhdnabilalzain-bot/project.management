import type { Milestone, SnapshotNode } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '../../../platform/audit/canonical-json.js';
import { milestonesAt } from './claim-layer.js';
import { sealedSnapshot, snapshotHash, type SnapshotContent } from './snapshot.js';

const node = (wbsNodeId: string, path: string): SnapshotNode => ({
  wbsNodeId,
  parentId: null,
  path,
  code: path,
  nameEn: path,
  nameAr: null,
  weightBp: null,
  nano: null,
  method: null,
  responsibleOrgId: null,
  plannedBp: null,
  claimedBp: null,
  certifiedBp: null,
});

const point = (scopeNodeId: string, weekEnding: string) => ({
  scopeNodeId,
  weekEnding,
  plannedBp: 0,
  claimedBp: null,
  certifiedBp: null,
});

const content: SnapshotContent = {
  projectId: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  dataDate: '2026-03-31',
  cutoffAt: '2026-04-01T06:00:00.000Z',
  weightSetVersion: 1,
  baselineVersion: null,
  nodes: [node('2', 'ROOT/B'), node('1', 'ROOT'), node('3', 'ROOT/A')],
  points: [point('b', '2026-01-08'), point('a', '2026-01-15'), point('a', '2026-01-08')],
  sections: { milestones: [], certifiedAfterDataDate: [] },
};

describe('the sealed snapshot', () => {
  it('matches the canonicaliser test vector of the design (§5.3)', () => {
    const text = canonicalJson({ b: 2, a: [1, 'x'] });

    expect(text).toBe('{"a":[1,"x"],"b":2}');
    expect(sha256Hex(text)).toBe(
      '8cbd548a32262b76a6536efe4e7ba86a0e811fcd0475d83a43e10acd0615aa37',
    );
  });

  it('orders nodes by path and points by scope then week, whatever order they came in', () => {
    const sealed = sealedSnapshot(content);

    expect(sealed.nodes.map((item) => item.path)).toEqual(['ROOT', 'ROOT/A', 'ROOT/B']);
    expect(sealed.points.map((item) => `${item.scopeNodeId} ${item.weekEnding}`)).toEqual([
      'a 2026-01-08',
      'a 2026-01-15',
      'b 2026-01-08',
    ]);
    const shuffled = { ...content, nodes: [...content.nodes].reverse() };
    expect(snapshotHash(sealedSnapshot(shuffled))).toBe(snapshotHash(sealed));
  });
});

describe('a milestone certified after the data date', () => {
  const milestone = (certifiedDate: string | null): Milestone => ({
    id: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
    code: 'M1',
    kind: 'stage',
    nameEn: 'Slab',
    nameAr: null,
    stage: null,
    plannedDate: '2026-03-01',
    forecastDate: null,
    forecastSource: null,
    certifiedDate,
    status: certifiedDate === null ? 'overdue' : 'certified',
    activityIds: [],
    rowVersion: 1,
  });

  it('is sealed as it stood on that date', () => {
    const [later, onTheDay] = milestonesAt(
      [milestone('2026-04-01'), milestone('2026-03-31')],
      '2026-03-31',
    );

    expect(later).toMatchObject({ certifiedDate: null, status: 'overdue' });
    expect(onTheDay).toMatchObject({ certifiedDate: '2026-03-31', status: 'certified' });
  });

  it('judges a milestone without a certificate on that date, not on the day of the freeze', () => {
    const [due, past] = milestonesAt(
      [milestone(null), { ...milestone(null), plannedDate: '2026-02-01' }],
      '2026-02-15',
    );

    // Both were "overdue" on the day the report was made.
    expect(due).toMatchObject({ plannedDate: '2026-03-01', status: 'upcoming' });
    expect(past).toMatchObject({ status: 'overdue' });
  });
});
