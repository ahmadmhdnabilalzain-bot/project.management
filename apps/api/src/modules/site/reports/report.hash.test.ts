import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '../../../platform/audit/canonical-json.js';
import { reportHash } from './report.hash.js';
import type { ReportFamily } from './report.repository.js';

const machine = { id: 'a', status: 'working', quantity: 1 };

/** Only what the hash reads; a line is hashed by whatever columns it has. */
const machineFamily = (status: string, equipment: object): ReportFamily =>
  ({
    report: { id: 'r', status },
    weather: null,
    sections: [],
    workLines: [],
    equipmentLines: [equipment],
    hindrances: [],
    notes: [],
    visitors: [],
    blockerLinks: [],
    evidence: [],
    manpower: [],
  }) as unknown as ReportFamily;

const EMPTY_REPORT_HASH = sha256Hex(
  canonicalJson({
    report: { id: 'r' },
    weather: null,
    sections: [],
    workLines: [],
    evidence: [],
    manpower: [],
  }),
);

const machineHash = (status: string, equipment: object = machine) =>
  reportHash(machineFamily(status, equipment), new Map());

describe('the hash of a locked report', () => {
  it('does not move with the workflow state of the report', () => {
    expect(machineHash('locked')).toBe(machineHash('countersigned'));
  });

  it('holds what held the work up', () => {
    const held = { ...machineFamily('locked', machine), hindrances: [{ id: 'h', hoursLost: 2 }] };

    expect(reportHash(held as unknown as ReportFamily, new Map())).not.toBe(machineHash('locked'));
  });

  it('holds what was noted', () => {
    const noted = { ...machineFamily('locked', machine), notes: [{ id: 'n', text: 'Gate open.' }] };

    expect(reportHash(noted as unknown as ReportFamily, new Map())).not.toBe(machineHash('locked'));
  });

  it('holds who visited', () => {
    const visited = { ...machineFamily('locked', machine), visitors: [{ id: 'v', headcount: 2 }] };

    expect(reportHash(visited as unknown as ReportFamily, new Map())).not.toBe(
      machineHash('locked'),
    );
  });

  it('is what it was for a report that holds nothing of a family added later', () => {
    const empty = { ...machineFamily('locked', machine), equipmentLines: [] };

    // The value of the body without those families, computed once: it must never move.
    expect(reportHash(empty as unknown as ReportFamily, new Map())).toBe(EMPTY_REPORT_HASH);
  });

  it('holds the state of a machine, which is what was seen on site', () => {
    expect(machineHash('locked', { ...machine, status: 'breakdown' })).not.toBe(
      machineHash('locked'),
    );
  });
});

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
      equipmentLines: [],
      hindrances: [],
      notes: [],
      visitors: [],
      blockerLinks: [],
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

  it.each(['blockerLinks', 'evidence', 'equipmentLines', 'hindrances', 'notes', 'visitors'])(
    'does not cover its %s',
    (family) => {
      const holding = (rows: readonly object[]) =>
        reportHash(
          {
            report: { id: 'r' },
            weather: null,
            sections: [without],
            workLines: [],
            equipmentLines: [],
            hindrances: [],
            notes: [],
            visitors: [],
            blockerLinks: [],
            evidence: [],
            manpower: [],
            [family]: rows,
          } as unknown as ReportFamily,
          new Map(),
        );

      expect(holding([{ id: 'x', sectionId: 's' }])).toBe(holding([]));
    },
  );

  it('covers that the company is missing and why', () => {
    expect(hash(without)).not.toBe(hash(section('not_reporting', 'Did not hand in.')));
  });

  it('covers what a company wrote and handed in', () => {
    expect(hash(section('submitted'), [line])).not.toBe(hash(section('submitted')));
  });
});

describe('the hash of a report that holds no machine', () => {
  it('is what it was before machines were recorded', () => {
    expect(hash(section('submitted'), [line])).toBe(
      'b8751af0aa10fc3ac1b92794ee868646c91cf24dbc7e6fb00fba86743379f334',
    );
  });
});
