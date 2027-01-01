import type { Programme, ProgrammeActivity } from '@pm/contracts';
import { readMspXml, readXer } from '@pm/schedule-files';
import { describe, expect, it } from 'vitest';
import { ProgrammeError } from './programme.errors.js';
import { buildFile, toFileProgramme, type WbsNodeName } from './programme.file.js';

const nodes: WbsNodeName[] = [
  { id: 'root', parentId: null, code: 'R', nameEn: 'Tower' },
  { id: 'leaf', parentId: 'root', code: 'S', nameEn: 'Structure' },
  { id: 'empty', parentId: 'root', code: 'E', nameEn: 'Nothing here' },
];

const activity: ProgrammeActivity = {
  id: 'a',
  wbsNodeId: 'leaf',
  code: 'A10',
  nameEn: 'Piling',
  nameAr: null,
  kind: 'task',
  durationDays: 5,
  calendarId: 'c',
  startNoEarlierThan: null,
  startNoLaterThan: null,
  finishNoEarlierThan: null,
  finishNoLaterThan: null,
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  responsibleOrgId: 'org',
  status: 'planned',
  earlyStart: '2027-01-04',
  earlyFinish: '2027-01-08',
  lateStart: '2027-01-04',
  lateFinish: '2027-01-08',
  totalFloatDays: 0,
  freeFloatDays: 0,
  critical: true,
};

const programme: Programme = {
  projectId: 'p',
  rowVersion: 2,
  projectStart: '2027-01-04',
  dataDate: null,
  mustFinishBy: null,
  lagCalendar: 'predecessor',
  projectFinish: '2027-01-08',
  calendars: [
    {
      id: 'c',
      name: 'Site week',
      weekdaysOff: [6, 7],
      holidays: [],
      extraWorkingDays: [],
      hoursPerDay: 8,
    },
  ],
  activities: [activity],
  links: [],
};

describe('a file built from the programme', () => {
  it('holds the nodes that have activities and the nodes above them, no others', () => {
    expect(toFileProgramme(programme, nodes).wbs.map((node) => node.key)).toEqual(['root', 'leaf']);
  });

  it.each([
    ['xer', readXer],
    ['xml', readMspXml],
  ] as const)('reads back from %s with its work and its dates', (format, read) => {
    const bytes = buildFile(format, programme, nodes);
    const file = read(bytes);
    expect(file.activities.map((a) => [a.name, a.durationDays])).toEqual([['Piling', 5]]);
    expect(file.wbs.map((node) => node.name)).toEqual(['Tower', 'Structure']);
    expect(new TextDecoder().decode(bytes)).toContain('2027-01-08');
  });

  it.each(['xer', 'xml'] as const)('is refused as %s when the format cannot hold it', (format) => {
    const limited = {
      ...activity,
      startNoEarlierThan: '2027-01-05',
      startNoLaterThan: '2027-01-06',
      finishNoLaterThan: '2027-02-01',
    };
    expect(() => buildFile(format, { ...programme, activities: [limited] }, nodes)).toThrow(
      ProgrammeError,
    );
  });
});
