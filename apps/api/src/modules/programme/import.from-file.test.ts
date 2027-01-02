import type { Programme } from '@pm/contracts';
import type { FileActivity, FileProgramme } from '@pm/schedule-files';
import { describe, expect, it } from 'vitest';
import { fromFileProgramme, REPORT_LIMITS } from './import.from-file.js';
import { datesOf } from './import.mapping.js';
import { toImportedProgramme } from './import.to-file.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = () => {
  let next = 0;
  return () => uuid(++next);
};

const ROOT = uuid(901);
const SUB = uuid(902);
const REST = uuid(903);

const activity = (key: string, wbsKey: string | null, more: Partial<FileActivity> = {}) => ({
  key,
  wbsKey,
  code: `A${key}`,
  name: 'Piling',
  kind: 'task' as const,
  durationDays: 3,
  calendarKey: '1',
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  startNoEarlierThan: null,
  startNoLaterThan: null,
  finishNoEarlierThan: null,
  finishNoLaterThan: null,
  ...more,
});

const DATED = {
  earlyStart: '2027-01-04',
  earlyFinish: '2027-01-06',
  lateStart: '2027-01-04',
  lateFinish: '2027-01-06',
  totalFloatDays: 0,
};
const EMPTY: Programme = {
  projectId: uuid(1),
  rowVersion: 1,
  projectStart: '2027-01-04',
  dataDate: null,
  mustFinishBy: null,
  lagCalendar: 'predecessor',
  isOwnCompanyView: false,
  projectFinish: null,
  calendars: [],
  activities: [],
  links: [],
};

const file = (more: Partial<FileProgramme>): FileProgramme => ({
  projectStart: '2027-01-04',
  dataDate: null,
  mustFinishBy: null,
  calendars: [
    {
      key: '1',
      name: 'Site week',
      weekdaysOff: [6, 7],
      holidays: [],
      extraWorkingDays: [],
      hoursPerDay: 8,
    },
  ],
  wbs: [],
  activities: [],
  links: [],
  warnings: [],
  ...more,
});

const node = (key: string, parentKey: string | null, code: string) => ({
  key,
  parentKey,
  code,
  name: code,
});

describe('where an imported activity goes', () => {
  const nodesOf = (wbs: FileProgramme['wbs'], project: { id: string; code: string }[]) => {
    const imported = fromFileProgramme(
      file({ wbs, activities: [activity('1', wbs.at(-1)?.key ?? null)] }),
      project,
      REST,
      ids(),
    );
    return imported.activities[0]?.wbsNodeId;
  };

  it('is the node with the same code, whatever the capitals, or the nearest above it', () => {
    const wbs = [node('10', null, 'root'), node('20', '10', 'Sub')];
    expect(nodesOf(wbs, [{ id: SUB, code: 'SUB' }])).toBe(SUB);
    expect(nodesOf(wbs, [{ id: ROOT, code: 'ROOT' }])).toBe(ROOT);
  });

  it('is the chosen node when no code matches one node only', () => {
    const wbs = [node('10', null, 'ROOT')];
    const twice = [
      { id: ROOT, code: 'ROOT' },
      { id: SUB, code: 'root' },
    ];
    expect(nodesOf(wbs, twice)).toBe(REST);
    expect(nodesOf([], [])).toBe(REST);
  });

  it('ends at a breakdown that goes round in a circle', () => {
    expect(nodesOf([node('10', '20', 'X'), node('20', '10', 'Y')], [])).toBe(REST);
  });
});

describe('the constraints of an imported activity', () => {
  /** "Start on" and "finish no later than": three limits, which two constraints cannot hold. */
  const THREE = {
    startNoEarlierThan: '2027-01-05',
    startNoLaterThan: '2027-01-05',
    finishNoLaterThan: '2027-02-01',
  };
  const imported = () =>
    fromFileProgramme(file({ activities: [activity('1', null, THREE)] }), [], REST, ids());

  it('go into the two slots, and what does not fit is reported', () => {
    const { activities, warnings } = imported();
    expect(activities[0]).toMatchObject({
      constraintType: 'startOn',
      constraintDate: '2027-01-05',
      constraint2Type: null,
    });
    expect(warnings).toContainEqual({ code: 'CONSTRAINT_UNSUPPORTED', ref: 'A1' });
  });

  it("stay the file's own in a write-back while the planner did not change them", () => {
    const [input] = imported().activities;
    if (input === undefined) throw new Error('No activity.');
    const written = (constraints: object) => {
      const held = { ...input, ...constraints, status: 'planned' as const, ...DATED };
      const programme: Programme = {
        ...EMPTY,
        activities: [{ ...held, freeFloatDays: 0, critical: true }],
      };
      const mapping = {
        activities: { [input.id]: { key: '100', wbsKey: null, nodeId: REST } },
        calendars: {},
        dates: {},
      };
      const original = { wbs: [], activities: [activity('100', null, THREE)] };
      return toImportedProgramme(programme, [], mapping, original, 'xer').programme.activities[0];
    };
    expect(written({})).toMatchObject(THREE);
    expect(written({ constraintDate: '2027-01-06' })).toMatchObject({
      startNoEarlierThan: '2027-01-06',
      finishNoLaterThan: null,
    });
  });
});

describe('what a report repeats of a file', () => {
  it('names the place of a refused value, and not the value', () => {
    const imported = fromFileProgramme(
      file({ activities: [activity('1', null, { name: 'Piling AED 90,000' })] }),
      [],
      REST,
      ids(),
    );
    expect(imported.faults).toEqual([{ table: 'activity', ref: '1', field: 'nameEn' }]);
  });

  it('refuses an id of the file that is free text', () => {
    const key = 'AED 90,000';
    const imported = fromFileProgramme(
      file({ activities: [activity(key, null, { code: 'A1' })] }),
      [],
      REST,
      ids(),
    );
    expect(imported.faults).toContainEqual({ table: 'activity', ref: '', field: 'id' });
    expect(JSON.stringify(imported.faults)).not.toContain('90');
  });

  it('stops listing faults at the limit', () => {
    const activities = Array.from({ length: REPORT_LIMITS.faults + 5 }, (_, i) =>
      activity(String(i), null, { name: '' }),
    );
    const imported = fromFileProgramme(file({ activities }), [], REST, ids());
    expect(imported.faults).toHaveLength(REPORT_LIMITS.faults);
  });
});

describe('the programme in the ids of its file', () => {
  const dated = {
    earlyStart: '2027-01-04',
    earlyFinish: '2027-01-06',
    lateStart: '2027-01-04',
    lateFinish: '2027-01-06',
    totalFloatDays: 0,
  };
  const programme = (wbsNodeId: string): Programme => ({
    projectId: uuid(1),
    rowVersion: 2,
    projectStart: '2027-01-04',
    dataDate: null,
    mustFinishBy: null,
    lagCalendar: 'predecessor',
    isOwnCompanyView: false,
    projectFinish: '2027-01-06',
    calendars: [],
    activities: [
      {
        id: uuid(10),
        wbsNodeId,
        code: 'A1',
        nameEn: 'Piling',
        nameAr: null,
        kind: 'task',
        durationDays: 3,
        calendarId: uuid(20),
        constraintType: null,
        constraintDate: null,
        constraint2Type: null,
        constraint2Date: null,
        actualStart: null,
        actualFinish: null,
        remainingDays: null,
        responsibleOrgId: null,
        status: 'planned',
        freeFloatDays: 0,
        critical: true,
        ...dated,
      },
    ],
    links: [],
  });
  const mapping = {
    activities: { [uuid(10)]: { key: '100', wbsKey: '20', nodeId: ROOT } },
    calendars: { [uuid(20)]: '1' },
    dates: { [uuid(10)]: datesOf(dated) },
  };
  const original = {
    wbs: [node('10', null, 'ROOT'), node('20', '10', 'SUB')],
    activities: [activity('100', '20')],
  };
  const nodes = [
    { id: ROOT, parentId: null, code: 'ROOT', nameEn: 'Tower' },
    { id: SUB, parentId: ROOT, code: 'SUB', nameEn: 'Substructure' },
  ];

  it('keeps the file node and hands over no date while nothing changed', () => {
    const back = toImportedProgramme(programme(ROOT), nodes, mapping, original, 'xer');
    expect(back.programme.activities[0]).toMatchObject({
      key: '100',
      wbsKey: '20',
      calendarKey: '1',
    });
    expect(back.programme.wbs).toEqual(original.wbs);
    expect(back.calculated.size).toBe(0);
  });

  it('adds the node a moved activity went to, with the nodes above it', () => {
    const back = toImportedProgramme(programme(SUB), nodes, mapping, original, 'xer');
    expect(back.programme.activities[0]?.wbsKey).toBe(SUB);
    expect(back.programme.wbs.map((n) => n.key)).toEqual(['10', '20', ROOT, SUB]);
  });
});

describe('the notes of a report', () => {
  const rounded = Array.from({ length: REPORT_LIMITS.warnings + 100 }, (_, i) => ({
    code: 'DURATION_ROUNDED' as const,
    ref: `A${String(i)}`,
  }));
  const skipped = [
    { code: 'LINK_SKIPPED' as const, ref: '7' },
    { code: 'ACTIVITY_SKIPPED' as const, ref: '8' },
  ];
  const read = () =>
    fromFileProgramme(
      file({ activities: [activity('1', '20')], warnings: [...rounded, ...skipped, ...skipped] }),
      [{ id: ROOT, code: 'ROOT' }],
      ROOT,
      ids(),
    );

  it('never cuts what was skipped, however many other notes come before it', () => {
    expect(read().skipped).toEqual(skipped);
  });

  it('counts the other notes it leaves out', () => {
    const { warnings, warningsLeftOut } = read();

    expect(warnings).toHaveLength(REPORT_LIMITS.warnings);
    // The rounded ones, and the one node of the file that no node of the project matches.
    expect(warnings.length + warningsLeftOut).toBe(rounded.length + 1);
  });
});
