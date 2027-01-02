import { describe, expect, it } from 'vitest';
import { reportHash } from './report.hash.js';
import type { ReportFamily } from './report.repository.js';

const section = (status: string, reason: string | null = null) => ({
  id: 's',
  ownerOrgId: 'o',
  status,
  summaryText: 'Poured level two.',
  noActivity: false,
  notReportingReason: reason,
});

/** Only what the hash reads; a row is hashed by whatever columns it has. */
const hash = (held: object, workLines: readonly object[] = [], summary?: string) =>
  reportHash(
    {
      report: { id: 'r' },
      weather: null,
      sections: [summary === undefined ? held : { ...held, summaryText: summary }],
      workLines,
      evidence: [],
      manpower: [],
    } as unknown as ReportFamily,
    new Map(),
  );

const line = { id: 'l', sectionId: 's', description: 'Blockwork' };

describe('the hash of a report that went without a company', () => {
  const without = section('not_reporting', 'Left the site.');

  it('does not cover what that company wrote', () => {
    expect(hash(without, [line], 'Other words.')).toBe(hash(without));
  });

  it('covers that the company is missing and why', () => {
    expect(hash(without)).not.toBe(hash(section('not_reporting', 'Did not hand in.')));
  });

  it('covers what a company wrote and handed in', () => {
    expect(hash(section('submitted'), [line])).not.toBe(hash(section('submitted')));
  });
});
