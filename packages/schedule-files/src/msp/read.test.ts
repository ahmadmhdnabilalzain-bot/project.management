/** Files written out by hand; the expected days are counted on a calendar. */
import { describe, expect, it } from 'vitest';
import { ScheduleFileError } from '../errors.js';
import { readMspXml } from './read.js';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const day = (type: number, working: number) =>
  `<WeekDay><DayType>${type}</DayType><DayWorking>${working}</DayWorking></WeekDay>`;
const exception = (from: string, to: string, working: number) =>
  `<Exception><TimePeriod><FromDate>${from}T00:00:00</FromDate><ToDate>${to}T23:59:00</ToDate></TimePeriod><DayWorking>${working}</DayWorking></Exception>`;

const calendars = `<Calendars>
  <Calendar><UID>1</UID><Name>Standard</Name><BaseCalendarUID>-1</BaseCalendarUID>
    <WeekDays>${[1, 2, 3, 4, 5, 6, 7].map((type) => day(type, type === 1 || type === 7 ? 0 : 1)).join('')}</WeekDays>
    <Exceptions>${exception('2027-03-09', '2027-03-11', 0)}</Exceptions></Calendar>
  <Calendar><UID>2</UID><Name>Pour days</Name><BaseCalendarUID>1</BaseCalendarUID>
    <WeekDays>${day(7, 1)}</WeekDays>
    <Exceptions>${exception('2027-03-10', '2027-03-10', 1)}</Exceptions></Calendar>
</Calendars>`;

const task = (uid: number, level: number, inner: string) =>
  `<Task><UID>${uid}</UID><OutlineLevel>${level}</OutlineLevel><Name>Task ${uid}</Name><WBS>1.${uid}</WBS>${inner}</Task>`;
const pred = (uid: number, type: number, lag: number) =>
  `<PredecessorLink><PredecessorUID>${uid}</PredecessorUID><Type>${type}</Type><LinkLag>${lag}</LinkLag></PredecessorLink>`;

const project = (tasks: string, head = '') =>
  bytes(`<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <StartDate>2027-01-04T08:00:00</StartDate><MinutesPerDay>480</MinutesPerDay>
  <CalendarUID>1</CalendarUID>${head}${calendars}<Tasks>${tasks}</Tasks></Project>`);

const GOOD = project(
  [
    task(0, 0, '<Summary>1</Summary>'),
    task(1, 1, '<Summary>1</Summary>'),
    task(2, 2, '<Duration>PT40H0M0S</Duration><CalendarUID>-1</CalendarUID>'),
    task(
      3,
      2,
      `<Duration>PT20H0M0S</Duration><CalendarUID>2</CalendarUID><ConstraintType>4</ConstraintType><ConstraintDate>2027-02-01T08:00:00</ConstraintDate>${pred(2, 1, 9600)}${pred(1, 1, 0)}`,
    ),
    task(4, 1, `<Duration>PT0H0M0S</Duration><Milestone>1</Milestone>${pred(3, 0, -4800)}`),
    task(
      5,
      1,
      '<Duration>PT16H0M0S</Duration><ActualStart>2027-01-04T08:00:00</ActualStart><ActualFinish>NA</ActualFinish><RemainingDuration>PT8H0M0S</RemainingDuration><ConstraintType>1</ConstraintType>',
    ),
  ].join(''),
  '<StatusDate>2027-01-11T17:00:00</StatusDate>',
);

const refusal = (input: Uint8Array): ScheduleFileError => {
  try {
    readMspXml(input);
  } catch (error) {
    if (error instanceof ScheduleFileError) return error;
    throw error;
  }
  throw new Error('not refused');
};

describe('reading a Project export', () => {
  const programme = readMspXml(GOOD);

  it('makes summary tasks the WBS and places the rest under them', () => {
    expect(programme.wbs).toEqual([{ key: '1', parentKey: null, code: '1.1', name: 'Task 1' }]);
    expect(programme.activities.map((a) => [a.code, a.wbsKey, a.kind, a.durationDays])).toEqual([
      ['2', '1', 'task', 5],
      ['3', '1', 'task', 3],
      ['4', null, 'finish_milestone', 0],
      ['5', null, 'task', 2],
    ]);
    expect(programme).toMatchObject({ projectStart: '2027-01-04', dataDate: '2027-01-11' });
  });

  it('inherits a base calendar and overrides it', () => {
    expect(programme.calendars).toEqual([
      expect.objectContaining({
        key: '1',
        weekdaysOff: [6, 7],
        holidays: ['2027-03-09', '2027-03-10', '2027-03-11'],
        extraWorkingDays: [],
      }),
      expect.objectContaining({
        key: '2',
        weekdaysOff: [7],
        holidays: ['2027-03-09', '2027-03-11'],
        extraWorkingDays: ['2027-03-10'],
      }),
    ]);
  });

  it('reads links, constraints and actuals', () => {
    expect(programme.links).toEqual([
      { predecessorKey: '2', successorKey: '3', type: 'FS', lagDays: 2 },
      { predecessorKey: '3', successorKey: '4', type: 'FF', lagDays: -1 },
    ]);
    const [, constrained, , started] = programme.activities;
    expect(constrained?.startNoEarlierThan).toBe('2027-02-01');
    expect(started).toMatchObject({ actualStart: '2027-01-04', remainingDays: 1 });
    expect(programme.warnings).toEqual([
      { code: 'DURATION_ROUNDED', ref: '3' },
      { code: 'CONSTRAINT_UNSUPPORTED', ref: '5' },
      { code: 'LINK_SKIPPED', ref: '3' },
    ]);
  });
});

describe('refusing a Project file', () => {
  it('refuses a document type, whatever it declares', () => {
    const bomb =
      '<!DOCTYPE Project [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><Project>&b;</Project>';
    expect(refusal(bytes(bomb)).code).toBe('FILE_UNSAFE');
    const external = '<!DOCTYPE p SYSTEM "file:///etc/passwd"><Project/>';
    expect(refusal(bytes(external)).code).toBe('FILE_UNSAFE');
  });

  it('refuses broken, deep, foreign and empty XML without quoting it', () => {
    const broken = refusal(bytes('<Project><ALERT></Project>'));
    expect(broken.code).toBe('FILE_MALFORMED');
    expect(broken.message).not.toContain('ALERT');
    expect(refusal(bytes('<a>'.repeat(100))).code).toBe('FILE_TOO_LARGE');
    expect(refusal(bytes('<Other/>')).code).toBe('FILE_NOT_RECOGNISED');
    expect(refusal(bytes('<Project/>')).code).toBe('FILE_ROW_INVALID');
  });

  it('refuses calendars based on each other', () => {
    const loop = bytes(
      '<Project><Calendars><Calendar><UID>1</UID><BaseCalendarUID>2</BaseCalendarUID></Calendar><Calendar><UID>2</UID><BaseCalendarUID>1</BaseCalendarUID></Calendar></Calendars></Project>',
    );
    expect(refusal(loop).code).toBe('FILE_MALFORMED');
  });

  it('names the faulty fields of a task', () => {
    const error = refusal(
      project(task(2, 1, '<Duration>five days</Duration><ActualStart>soon</ActualStart>')),
    );
    expect(error.faults.map((fault) => fault.field)).toEqual(['ActualStart', 'Duration']);
  });
});

describe('the odd corners of a Project file', () => {
  const withCalendar = (inner: string, tasks = '') =>
    bytes(
      `<Project><StartDate>2027-01-04T08:00:00</StartDate><CalendarUID>1</CalendarUID><Calendars><Calendar><UID>1</UID>${inner}</Calendar></Calendars><Tasks>${tasks}</Tasks></Project>`,
    );
  const period = (from: string, to: string) =>
    `<TimePeriod><FromDate>${from}T00:00:00</FromDate><ToDate>${to}T00:00:00</ToDate></TimePeriod>`;
  const one = task(1, 1, '<Duration>PT8H0M0S</Duration>');

  it('reads the older form of a dated exception', () => {
    const old = `<WeekDays><WeekDay><DayType>0</DayType><DayWorking>0</DayWorking>${period('2027-01-05', '2027-01-06')}</WeekDay></WeekDays>`;
    const programme = readMspXml(withCalendar(old, `${one}<Task><IsNull>1</IsNull></Task>`));
    expect(programme.calendars[0]?.holidays).toEqual(['2027-01-05', '2027-01-06']);
    expect(programme.activities).toHaveLength(1);
    expect(programme.dataDate).toBeNull();
  });

  it.each([
    ['DayType', `<WeekDays>${day(9, 1)}</WeekDays>`],
    ['WeekDays', `<WeekDays>${[1, 2, 3, 4, 5, 6, 7].map((t) => day(t, 0)).join('')}</WeekDays>`],
    [
      'TimePeriod',
      `<Exceptions><Exception>${period('2027-01-06', '2027-01-05')}</Exception></Exceptions>`,
    ],
  ])('names a faulty %s', (field, inner) => {
    expect(refusal(withCalendar(inner, one)).faults.map((f) => f.field)).toContain(field);
  });

  it('refuses an exception of too many days, alone or together', () => {
    const long = `<Exceptions>${exception('2000-01-01', '2050-01-01', 0)}</Exceptions>`;
    expect(refusal(withCalendar(long)).code).toBe('FILE_TOO_LARGE');
    const many = `<Exceptions>${exception('2000-01-01', '2008-01-01', 0)}${exception('2020-01-01', '2028-01-01', 0)}</Exceptions>`;
    expect(refusal(withCalendar(many)).code).toBe('FILE_TOO_LARGE');
  });

  it('names a faulty day length, task id, calendar and link', () => {
    const minutes = project('', '<MinutesPerDay>0</MinutesPerDay>').slice();
    const text = new TextDecoder()
      .decode(minutes)
      .replace('<MinutesPerDay>480</MinutesPerDay>', '');
    expect(refusal(bytes(text)).faults[0]?.field).toBe('MinutesPerDay');
    const bad = refusal(
      project(
        `${task(2, 1, '<Duration>PT8H0M0S</Duration>')}<Task><UID>x</UID><CalendarUID>9</CalendarUID>${pred(2, 9, 0).replace('<LinkLag>0</LinkLag>', '<LinkLag>soon</LinkLag>')}</Task>`,
      ),
    );
    expect(bad.faults.map((fault) => fault.field)).toEqual([
      'UID',
      'CalendarUID',
      'Type',
      'LinkLag',
    ]);
  });

  it('warns about a lag it rounds and a constraint without a date', () => {
    const programme = readMspXml(
      project(
        task(1, 1, '<Duration>PT8H0M0S</Duration><ConstraintType>4</ConstraintType>') +
          task(2, 1, `<Duration>PT0H0M0S</Duration><Milestone>1</Milestone>`) +
          task(3, 1, `<Duration>PT8H0M0S</Duration>${pred(1, 1, 1200)}`),
      ),
    );
    expect(programme.activities[1]?.kind).toBe('start_milestone');
    expect(programme.warnings).toEqual([
      { code: 'CONSTRAINT_UNSUPPORTED', ref: '1' },
      { code: 'LAG_ROUNDED', ref: '3' },
    ]);
  });
});

describe('calendars that multiply', () => {
  const calendar = (uid: number, inner: string) =>
    `<Calendar><UID>${uid}</UID><BaseCalendarUID>${uid - 1}</BaseCalendarUID>${inner}</Calendar>`;
  const file = (calendars: string) =>
    bytes(`<Project><Calendars>${calendars}</Calendars></Project>`);

  it('refuses dates that add up along a chain of bases', () => {
    const chain = [2000, 2008, 2016]
      .map((year, i) =>
        calendar(
          i + 1,
          `<Exceptions>${exception(`${year}-01-01`, `${year + 6}-01-01`, 0)}</Exceptions>`,
        ),
      )
      .join('');
    expect(refusal(file(chain)).code).toBe('FILE_TOO_LARGE');
  });

  // Ten times 365 days fit into the 4,000 of a calendar, the eleventh does not. The dates are the
  // same each time, so only a charge for every repeat, made before it is expanded, refuses it.
  it('charges a repeated period each time, and stops at the one that is too many', () => {
    const repeated = (times: number) =>
      file(
        calendar(
          1,
          `<Exceptions>${exception('2027-01-01', '2027-12-31', 0).repeat(times)}</Exceptions>`,
        ),
      );
    expect(refusal(repeated(10)).code).not.toBe('FILE_TOO_LARGE');
    expect(refusal(repeated(11)).message).toBe('The calendars have too many exception days.');
    expect(refusal(repeated(20_000)).message).toBe('The calendars have too many exception days.');
  });

  it('refuses too many calendars', () => {
    const many = Array.from({ length: 201 }, (_, i) => calendar(i + 1, '')).join('');
    expect(refusal(file(many)).code).toBe('FILE_TOO_LARGE');
  });
});
