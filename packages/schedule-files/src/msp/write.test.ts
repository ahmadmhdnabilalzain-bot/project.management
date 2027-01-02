/** Write, then read again: what was changed is there, and everything else is the file's own. */
import { describe, expect, it } from 'vitest';
import { ScheduleFileError } from '../errors.js';
import type { FileActivity, FileProgramme } from '../model.js';
import { readMspXml } from './read.js';
import { writeMspXml } from './write.js';

const weekDay = (type: number): string =>
  `<WeekDay><DayType>${type}</DayType><DayWorking>0</DayWorking></WeekDay>`;
const task = (uid: number, level: number, more: string): string =>
  `    <Task><UID>${uid}</UID><ID>${uid}</ID><OutlineLevel>${level}</OutlineLevel>${more}</Task>`;
const work = (name: string, more = ''): string =>
  `<Name>${name}</Name><Duration>PT40H0M0S</Duration>${more}`;

const XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<Project xmlns="http://schemas.microsoft.com/project">',
  '  <MinutesPerDay>480</MinutesPerDay>',
  '  <CalendarUID>1</CalendarUID>',
  '  <StartDate>2027-01-04T07:00:00</StartDate>',
  '  <Calendars>',
  `    <Calendar><UID>1</UID><Name>Standard</Name><BaseCalendarUID>-1</BaseCalendarUID><WeekDays>${weekDay(1)}${weekDay(7)}</WeekDays></Calendar>`,
  '    <Calendar><UID>2</UID><Name>Crew</Name><BaseCalendarUID>1</BaseCalendarUID></Calendar>',
  '    <Calendar><UID>3</UID><Name>Unused</Name><BaseCalendarUID>-1</BaseCalendarUID></Calendar>',
  '  </Calendars>',
  '  <Tasks>',
  task(0, 0, '<Name>Whole</Name>'),
  task(1, 1, '<Name>Tower</Name><WBS>1</WBS><Summary>1</Summary>'),
  task(2, 2, work('Piling caf\u00e9', '<CalendarUID>2</CalendarUID><Cost>125000</Cost>')),
  task(
    3,
    2,
    work(
      'Caps',
      '<PredecessorLink><PredecessorUID>2</PredecessorUID><Type>1</Type><LinkLag>4800</LinkLag></PredecessorLink>',
    ),
  ),
  task(4, 1, '<Name>Yard</Name><WBS>2</WBS><Summary>1</Summary>'),
  '    <Task><UID>9</UID><IsNull>1</IsNull></Task>',
  task(5, 2, work('Fence')),
  '  </Tasks>',
  '  <Assignments>',
  '    <Assignment><TaskUID>2</TaskUID><Units>1</Units></Assignment>',
  '    <Assignment><TaskUID>3</TaskUID><Units>2</Units></Assignment>',
  '  </Assignments>',
  '</Project>',
  '',
].join('\r\n');

const original = new TextEncoder().encode(XML);
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const was = readMspXml(original);

const activity = (key: string): FileActivity => {
  const found = was.activities.find((a) => a.key === key);
  if (found === undefined) throw new Error('The sample has no such task.');
  return found;
};
const withActivity = (key: string, change: Partial<FileActivity>): FileProgramme => ({
  ...was,
  activities: was.activities.map((a) => (a.key === key ? { ...a, ...change } : a)),
});

describe('Project XML written back', () => {
  it.each([
    ['as it came', original],
    ['with a byte order mark', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), original])],
    ['in the Windows code page', Buffer.from(XML.replace('UTF-8', 'windows-1252'), 'latin1')],
  ])('gives back the same bytes without edits, %s', (_name, bytes) => {
    const out = writeMspXml({ original: bytes, programme: readMspXml(bytes) });
    expect(Buffer.from(out.bytes).equals(Buffer.from(bytes))).toBe(true);
    expect(out.warnings).toEqual([]);
  });

  it('writes only the values that changed', () => {
    const { bytes } = writeMspXml({
      original,
      programme: withActivity('2', { durationDays: 6, name: '\u0635\u0628 <raft>' }),
    });
    expect(text(bytes)).toBe(
      XML.replace(
        work('Piling caf\u00e9'),
        '<Name>&#x635;&#x628; &lt;raft&gt;</Name><Duration>PT48H0M0S</Duration>',
      ),
    );
    expect(readMspXml(bytes).activities[0]?.name).toBe('\u0635\u0628 <raft>');
  });

  it('adds, moves and removes tasks, links and what hangs on them', () => {
    const added: FileActivity = {
      ...activity('5'),
      key: 'new',
      code: 'A2000',
      wbsKey: 'w-new',
      name: 'Gate',
    };
    const { bytes, warnings } = writeMspXml({
      original,
      programme: {
        ...was,
        wbs: [...was.wbs, { key: 'w-new', parentKey: '4', code: '2.1', name: 'Gates' }],
        activities: [{ ...activity('3'), wbsKey: '4' }, activity('5'), added],
        links: [{ predecessorKey: '5', successorKey: 'new', type: 'SS', lagDays: -1 }],
      },
    });
    const read = readMspXml(bytes);
    expect(read.wbs.map((n) => [n.key, n.parentKey, n.name])).toEqual([
      ['1', null, 'Tower'],
      ['4', null, 'Yard'],
      ['10', '4', 'Gates'],
    ]);
    expect(read.activities.map((a) => [a.key, a.wbsKey, a.name])).toEqual([
      ['5', '4', 'Fence'],
      // The new summary stands before the task that moved in after it.
      ['11', '10', 'Gate'],
      ['3', '4', 'Caps'],
    ]);
    expect(read.links).toEqual([
      { predecessorKey: '5', successorKey: '11', type: 'SS', lagDays: -1 },
    ]);
    expect(text(bytes)).not.toContain('<TaskUID>2</TaskUID>');
    expect(text(bytes)).toContain('<TaskUID>3</TaskUID>');
    expect(warnings).toEqual([{ code: 'CODE_NOT_KEPT', ref: 'new' }]);
  });

  it('changes constraints, actuals, dates, a lag and the project fields', () => {
    const { bytes, warnings } = writeMspXml({
      original,
      programme: {
        ...withActivity('3', {
          startNoEarlierThan: '2027-02-01',
          actualStart: '2027-01-11',
          remainingDays: 2,
          code: 'C-1',
        }),
        projectStart: '2027-01-05',
        dataDate: '2027-01-11',
        mustFinishBy: '2027-06-01',
        links: was.links.map((link) => ({ ...link, lagDays: 3 })),
      },
      calculated: new Map([
        [
          '3',
          {
            earlyStart: '2027-01-12',
            earlyFinish: '2027-01-18',
            lateStart: null,
            lateFinish: null,
            totalFloatDays: 2,
          },
        ],
      ]),
    });
    const read = readMspXml(bytes);
    expect(read).toMatchObject({ projectStart: '2027-01-05', dataDate: '2027-01-11' });
    expect(read.activities[1]).toMatchObject({
      startNoEarlierThan: '2027-02-01',
      actualStart: '2027-01-11',
      remainingDays: 2,
    });
    expect(read.links[0]?.lagDays).toBe(3);
    expect(text(bytes)).toContain('<TotalSlack>9600</TotalSlack>');
    expect(warnings.map((w) => w.code)).toEqual(['MUST_FINISH_NOT_KEPT', 'CODE_NOT_KEPT']);
  });

  it('writes a changed calendar by itself, and the calendar that was based on it', () => {
    const { bytes } = writeMspXml({
      original,
      programme: {
        ...was,
        calendars: was.calendars.map((c) =>
          c.key === '1' ? { ...c, holidays: ['2027-03-10'], extraWorkingDays: ['2027-03-13'] } : c,
        ),
      },
    });
    const read = readMspXml(bytes);
    expect(read.calendars.map((c) => [c.key, c.holidays, c.weekdaysOff])).toEqual([
      ['1', ['2027-03-10'], [6, 7]],
      // The crew calendar keeps what it had: its own now, not inherited.
      ['2', [], [6, 7]],
    ]);
    expect(text(bytes)).toContain('<Name>Unused</Name>');
    expect(text(bytes).match(/<Calendar>/g)).toHaveLength(3);
  });

  it('builds a whole file from a programme that was not imported', () => {
    const programme: FileProgramme = {
      ...was,
      projectStart: '2027-03-01',
      calendars: [
        {
          key: 'cal',
          name: 'Six day',
          weekdaysOff: [7],
          holidays: ['2027-03-10'],
          extraWorkingDays: [],
          hoursPerDay: 8,
        },
      ],
      wbs: [
        { key: 'child', parentKey: 'root', code: 'C', name: 'Child' },
        { key: 'root', parentKey: null, code: 'R', name: 'Root' },
      ],
      activities: [
        { ...activity('5'), key: 'a', calendarKey: 'cal', wbsKey: 'child' },
        {
          ...activity('5'),
          key: 'm',
          kind: 'finish_milestone',
          durationDays: 0,
          calendarKey: 'cal',
          wbsKey: null,
        },
      ],
      links: [{ predecessorKey: 'a', successorKey: 'm', type: 'FS', lagDays: 0 }],
    };
    const { bytes } = writeMspXml({ programme });
    const read = readMspXml(bytes);
    expect(read.projectStart).toBe('2027-03-01');
    expect(read.calendars).toEqual([{ ...programme.calendars[0], key: '1' }]);
    expect(read.wbs.map((n) => [n.name, n.parentKey])).toEqual([
      ['Root', null],
      ['Child', '2'],
    ]);
    expect(read.activities.map((a) => [a.name, a.kind, a.durationDays])).toEqual([
      ['Fence', 'task', 5],
      ['Fence', 'finish_milestone', 0],
    ]);
    expect(read.links).toHaveLength(1);
    expect(text(bytes)).not.toContain('125000');
  });

  it.each([
    [
      'two constraints',
      withActivity('3', { startNoEarlierThan: '2027-02-01', finishNoLaterThan: '2027-03-01' }),
    ],
    ['a calendar that is not there', withActivity('3', { calendarKey: 'nowhere' })],
    ['a summary that is not there', withActivity('3', { wbsKey: 'nowhere' })],
    [
      'an id of the file for a new task',
      { ...was, activities: [...was.activities, { ...activity('3'), key: '9' }] },
    ],
    [
      'a breakdown in a circle',
      { ...was, wbs: [...was.wbs, { key: 'x', parentKey: 'x', code: 'X', name: 'X' }] },
    ],
    [
      'a link to nothing',
      {
        ...was,
        links: [{ predecessorKey: '2', successorKey: 'nowhere', type: 'FS' as const, lagDays: 0 }],
      },
    ],
  ])('refuses %s', (_name, programme) => {
    expect(() => writeMspXml({ original, programme })).toThrow(ScheduleFileError);
  });
});

/** The order of the official MSPDI schema (mspdi_pj12.xsd), of the elements these tests write. */
const SCHEMA_ORDER = [
  'UID',
  'ID',
  'Name',
  'OutlineLevel',
  'Duration',
  'EarlyStart',
  'EarlyFinish',
  'LateStart',
  'LateFinish',
  'TotalSlack',
  'PercentComplete',
  'ConstraintType',
  'CalendarUID',
  'PredecessorLink',
  'Baseline',
];
const BASELINE = '<Baseline><Number>0</Number></Baseline>';

describe('the order of the elements of a written task', () => {
  const ordered =
    '<Task><UID>5</UID><ID>5</ID><Name>Fence</Name><OutlineLevel>2</OutlineLevel>' +
    `<Duration>PT40H0M0S</Duration><PercentComplete>0</PercentComplete>${BASELINE}</Task>`;
  const source = XML.replace(task(5, 2, work('Fence')), ordered);
  const bytes = new TextEncoder().encode(source);
  const read_ = readMspXml(bytes);
  const link = { predecessorKey: '2', successorKey: '5', type: 'FS', lagDays: 1 } as const;
  const dates = {
    earlyStart: '2027-01-11',
    earlyFinish: '2027-01-15',
    lateStart: null,
    lateFinish: null,
    totalFloatDays: null,
  };
  const written = text(
    writeMspXml({
      original: bytes,
      programme: { ...read_, links: [...read_.links, link] },
      calculated: new Map([['5', dates]]),
    }).bytes,
  );
  const fence = /<Task><UID>5<\/UID>.*?<\/Task>/s.exec(written)?.[0] ?? '';

  it('puts_a_new_link_before_the_baseline_and_the_dates_before_the_progress', () => {
    const names = [...fence.matchAll(/<(\w+)>/g)].map((match) => match[1] ?? '');
    const places = names.filter((name) => SCHEMA_ORDER.includes(name) && name !== 'UID');
    const ranks = places.map((name) => SCHEMA_ORDER.indexOf(name));

    expect(places).toContain('PredecessorLink');
    expect(places).toContain('EarlyStart');
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});

describe('a deleted link', () => {
  it('leaves_the_file', () => {
    const result = writeMspXml({ original, programme: { ...was, links: [] } });

    expect(text(result.bytes)).not.toContain('PredecessorLink');
    expect(readMspXml(result.bytes).links).toEqual([]);
  });
});

describe('a changed lag', () => {
  it('is_written_before_the_lag_format_of_a_link_that_had_none', () => {
    const source = XML.replace('<LinkLag>4800</LinkLag>', '<LagFormat>7</LagFormat>');
    const bytes = new TextEncoder().encode(source);
    const read_ = readMspXml(bytes);
    const links = read_.links.map((link) => ({ ...link, lagDays: 2 }));

    const result = writeMspXml({ original: bytes, programme: { ...read_, links } });

    expect(text(result.bytes)).toContain('<LinkLag>9600</LinkLag><LagFormat>7</LagFormat>');
  });
});
