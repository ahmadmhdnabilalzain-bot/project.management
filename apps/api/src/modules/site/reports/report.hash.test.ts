import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '../../../platform/audit/canonical-json.js';
import { reportHash } from './report.hash.js';
import type { ReportFamily } from './report.repository.js';

const machine = { id: 'a', status: 'working', quantity: 1 };

/** Only what the hash reads; a line is hashed by whatever columns it has. */
const family = (status: string, equipment: object): ReportFamily =>
  ({
    report: { id: 'r', status },
    weather: null,
    sections: [],
    workLines: [],
    equipmentLines: [equipment],
    hindrances: [],
    notes: [],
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

const hash = (status: string, equipment: object = machine) =>
  reportHash(family(status, equipment), new Map());

describe('the hash of a locked report', () => {
  it('does not move with the workflow state of the report', () => {
    expect(hash('locked')).toBe(hash('countersigned'));
  });

  it('holds what held the work up', () => {
    const held = { ...family('locked', machine), hindrances: [{ id: 'h', hoursLost: 2 }] };

    expect(reportHash(held as unknown as ReportFamily, new Map())).not.toBe(hash('locked'));
  });

  it('holds what was noted', () => {
    const noted = { ...family('locked', machine), notes: [{ id: 'n', text: 'Gate open.' }] };

    expect(reportHash(noted as unknown as ReportFamily, new Map())).not.toBe(hash('locked'));
  });

  it('is what it was for a report that holds nothing of a family added later', () => {
    const empty = { ...family('locked', machine), equipmentLines: [] };

    // The value of the body without those families, computed once: it must never move.
    expect(reportHash(empty as unknown as ReportFamily, new Map())).toBe(EMPTY_REPORT_HASH);
  });

  it('holds the state of a machine, which is what was seen on site', () => {
    expect(hash('locked', { ...machine, status: 'breakdown' })).not.toBe(hash('locked'));
  });
});
