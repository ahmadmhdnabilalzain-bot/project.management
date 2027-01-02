import type { Programme, ProgrammeActivity } from '@pm/contracts';
import { readMspXml, readXer } from '@pm/schedule-files';
import { describe, expect, it } from 'vitest';
import { constraintsNotKeptHeader } from './programme-export.headers.js';
import {
  buildFile,
  constraintsNotKept,
  toFileProgramme,
  type WbsNodeName,
} from './programme.file.js';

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
  constraintType: null,
  constraintDate: null,
  constraint2Type: null,
  constraint2Date: null,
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
  isOwnCompanyView: false,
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
    expect(toFileProgramme(programme, nodes, 'xer').wbs.map((node) => node.key)).toEqual([
      'root',
      'leaf',
    ]);
  });

  it.each([
    ['xer', readXer],
    ['xml', readMspXml],
  ] as const)('reads back from %s with its work and its dates', (format, read) => {
    const bytes = buildFile(format, programme, nodes).bytes;
    const file = read(bytes);
    expect(file.activities.map((a) => [a.name, a.durationDays])).toEqual([['Piling', 5]]);
    expect(file.wbs.map((node) => node.name)).toEqual(['Tower', 'Structure']);
    expect(new TextDecoder().decode(bytes)).toContain('2027-01-08');
  });

  const constrained = (constraints: Partial<ProgrammeActivity>): Programme => ({
    ...programme,
    activities: [{ ...activity, ...constraints }],
  });
  const two = constrained({
    constraintType: 'startNoEarlierThan',
    constraintDate: '2027-01-05',
    constraint2Type: 'finishNoLaterThan',
    constraint2Date: '2027-02-01',
  });

  it('keeps two constraints in an XER', () => {
    const [file] = readXer(buildFile('xer', two, nodes).bytes).activities;
    expect(file).toMatchObject({
      startNoEarlierThan: '2027-01-05',
      finishNoLaterThan: '2027-02-01',
    });
    expect(constraintsNotKept('xer', two)).toEqual([]);
  });

  it('puts the primary one into Project XML and names what it left out', () => {
    const [file] = readMspXml(buildFile('xml', two, nodes).bytes).activities;
    expect(file).toMatchObject({ startNoEarlierThan: '2027-01-05', finishNoLaterThan: null });
    expect(constraintsNotKept('xml', two)).toEqual(['A10']);
    expect(constraintsNotKeptHeader('xml', two)).toEqual({
      'x-pm-constraints-not-kept': 'A10',
    });
  });

  it.each(['xer', 'xml'] as const)('reads "start on" back from %s', (format) => {
    const on = constrained({ constraintType: 'startOn', constraintDate: '2027-01-05' });
    const read = format === 'xer' ? readXer : readMspXml;
    expect(read(buildFile(format, on, nodes).bytes).activities[0]).toMatchObject({
      startNoEarlierThan: '2027-01-05',
      startNoLaterThan: '2027-01-05',
    });
  });
});
