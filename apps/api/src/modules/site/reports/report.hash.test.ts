import { describe, expect, it } from 'vitest';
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
    evidence: [],
    manpower: [],
  }) as unknown as ReportFamily;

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

  it('holds the state of a machine, which is what was seen on site', () => {
    expect(hash('locked', { ...machine, status: 'breakdown' })).not.toBe(hash('locked'));
  });
});
