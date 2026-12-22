import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type DoorStatus, RECORD_DOORS } from './record-doors.js';

const API_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The doors the module-switch design names. Removing one needs a change here, in review. */
const DESIGNED_DOORS = [
  'attachments',
  'exports',
  'my-work',
  'notifications',
  'search',
  'widgets',
  'workflow-decision',
];

/** A wired door has a test file that exercises `isRecordTypeEnabled`. */
function findDoorProblems(
  doors: Readonly<Record<string, DoorStatus>>,
  read: (path: string) => string | undefined,
): string[] {
  return Object.entries(doors).flatMap(([door, status]) => {
    if (status.state === 'open') {
      return status.note.trim() === '' ? [`${door} is open without a note`] : [];
    }
    return read(status.test)?.includes('isRecordTypeEnabled')
      ? []
      : [`${door} is marked wired, but ${status.test} does not test isRecordTypeEnabled`];
  });
}

const readTest = (path: string): string | undefined =>
  existsSync(API_ROOT + path) ? readFileSync(API_ROOT + path, 'utf8') : undefined;

describe('record doors', () => {
  it('keeps every designed door listed', () => {
    expect(Object.keys(RECORD_DOORS).sort()).toEqual(DESIGNED_DOORS);
  });

  it('marks no door wired without a test', () => {
    expect(findDoorProblems(RECORD_DOORS, readTest)).toEqual([]);
  });

  it('fails for a door marked wired whose test is missing or does not ask', () => {
    const wired = { search: { state: 'wired', test: 'x.test.ts' } } as const;
    expect(findDoorProblems(wired, () => undefined)).toHaveLength(1);
    expect(findDoorProblems(wired, () => 'it works')).toHaveLength(1);
    expect(findDoorProblems(wired, () => 'isRecordTypeEnabled')).toEqual([]);
  });
});
