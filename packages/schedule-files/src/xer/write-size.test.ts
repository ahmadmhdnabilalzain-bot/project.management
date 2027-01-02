/** A programme at the limits is written in seconds, and an id spread cannot overflow. */
import { describe, expect, it } from 'vitest';
import { writeMspXml } from '../msp/write.js';
import type { FileActivity, FileProgramme } from '../model.js';
import { writeXer } from './write.js';

const activity = (i: number): FileActivity => ({
  key: `a${i}`,
  wbsKey: null,
  code: `A${i}`,
  name: 'Work',
  kind: 'task',
  durationDays: 1,
  calendarKey: 'c',
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  startNoEarlierThan: null,
  startNoLaterThan: null,
  finishNoEarlierThan: null,
  finishNoLaterThan: null,
});

const programme = (count: number): FileProgramme => ({
  projectStart: '2027-01-04',
  dataDate: null,
  mustFinishBy: null,
  calendars: [
    {
      key: 'c',
      name: 'Week',
      weekdaysOff: [6, 7],
      holidays: [],
      extraWorkingDays: [],
      hoursPerDay: 8,
    },
  ],
  wbs: [],
  warnings: [],
  activities: Array.from({ length: count }, (_, i) => activity(i)),
  // Every activity before the last precedes it: the worst case for one task's links.
  links: Array.from({ length: count - 1 }, (_, i) => ({
    predecessorKey: `a${i}`,
    successorKey: `a${count - 1}`,
    type: 'FS' as const,
    lagDays: 0,
  })),
});

describe('a large programme', () => {
  it.each([
    ['XER', (p: FileProgramme) => writeXer({ programme: p })],
    ['Project XML', (p: FileProgramme) => writeMspXml({ programme: p }).bytes],
  ])(
    'is written as %s in seconds',
    (_name, write) => {
      const large = programme(20_000);
      const started = performance.now();
      expect(write(large).byteLength).toBeGreaterThan(1_000_000);
      expect(performance.now() - started).toBeLessThan(20_000);
    },
    60_000,
  );
});
