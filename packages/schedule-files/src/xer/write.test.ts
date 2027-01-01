/** Write, then read again: what was changed is there, and everything else is the file's own text. */
import { describe, expect, it } from 'vitest';
import { ScheduleFileError } from '../errors.js';
import type { FileActivity, FileProgramme } from '../model.js';
import { readXer } from './read.js';
import { writeXer } from './write.js';

const shift = '(0||0(s|07:00|f|17:00)())';
const week = [1, 2, 3, 4, 5, 6, 7]
  .map((day) => `(0||${day}()(${day === 1 || day === 7 ? '' : shift}))`)
  .join('\x7f\x7f');
const DATA = `(0||CalendarData()((0||DaysOfWeek()(${week}))(0||VIEW(ShowTotal|N)())(0||Exceptions()((0||0(d|46388)())))))`;

const LINES = [
  'ERMHDR\t19.12\t2027-01-01',
  '%T\tPROJECT',
  '%F\tproj_id\tplan_start_date\tlast_recalc_date\tplan_end_date\tsecret_field',
  '%R\t1\t2027-01-04 08:00\t2027-01-11 08:00\t\tkeep',
  '%T\tCALENDAR',
  '%F\tclndr_id\tclndr_name\tday_hr_cnt\tclndr_data',
  `%R\t10\tFive day\t8\t${DATA}`,
  `%R\t11\tUnused\t8\t${DATA}`,
  '%T\tPROJWBS',
  '%F\twbs_id\tproj_id\tparent_wbs_id\twbs_short_name\twbs_name',
  '%R\t100\t1\t\tTWR\tTower',
  '%T\tTASK',
  '%F\ttask_id\tproj_id\twbs_id\tclndr_id\ttask_code\ttask_name\ttask_type\tstatus_code\ttarget_drtn_hr_cnt\tremain_drtn_hr_cnt\tact_start_date\tact_end_date\tcstr_type\tcstr_date\tcstr_type2\tcstr_date2\tearly_start_date\ttarget_cost',
  '%R\t1000\t1\t100\t10\tA1000\tPiling caf\u00e9\tTT_Task\tTK_NotStart\t37\t37\t\t\t\t\t\t\t2027-01-11 07:30\t125000',
  '%R\t1001\t1\t100\t10\tA1001\tCaps\tTT_Task\tTK_NotStart\t40\t40\t\t\tCS_MANDSTART\t2027-02-01 06:00\t\t\t\t900',
  '%R\t1002\t1\t100\t10\tA1002\tLevel of effort\tTT_LOE\tTK_NotStart\t40\t40\t\t\t\t\t\t\t\t',
  '%T\tTASKPRED',
  '%F\ttask_pred_id\ttask_id\tpred_task_id\tpred_type\tlag_hr_cnt',
  '%R\t7\t1001\t1000\tPR_FS\t12',
  '%T\tTASKRSRC',
  '%F\ttaskrsrc_id\ttask_id\ttarget_qty',
  '%R\t1\t1000\t5',
  '%R\t2\t1001\t6',
  '%T\tUDFTYPE',
  '%F\tudf_type_id\ttable_name',
  '%R\t1\tTASK',
  '%R\t2\tPROJECT',
  '%T\tUDFVALUE',
  '%F\tudf_type_id\tfk_id\tudf_text',
  '%R\t1\t1001\tnote',
  '%R\t2\t1001\tproject note',
  '%E',
];
const utf8 = (lines: readonly string[], end = '\r\n'): Uint8Array =>
  Buffer.from(lines.join(end) + end, 'utf8');
const cp1252 = Buffer.from(LINES.join('\n'), 'latin1');

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('utf8');
const rowsOf = (bytes: Uint8Array): string[] => text(bytes).split(/\r\n|\n/);
const first = <T>(list: readonly T[]): T => {
  const [item] = list;
  if (item === undefined) throw new Error('The sample has no such row.');
  return item;
};
const edit = (
  programme: FileProgramme,
  key: string,
  change: Partial<FileActivity>,
): FileProgramme => ({
  ...programme,
  activities: programme.activities.map((a) => (a.key === key ? { ...a, ...change } : a)),
});

describe('XER written back', () => {
  it.each([
    ['with Windows line ends', utf8(LINES)],
    ['with Unix line ends', utf8(LINES, '\n')],
    ['with a byte order mark', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8(LINES)])],
    ['in the Windows code page, no last line end', cp1252],
  ])('gives back the same bytes without edits, %s', (_name, original) => {
    const out = writeXer({ original, programme: readXer(original) });
    expect(Buffer.from(out).equals(Buffer.from(original))).toBe(true);
  });

  it('writes only the field that changed, in hours of the calendar', () => {
    const original = utf8(LINES);
    const out = writeXer({
      original,
      programme: edit(readXer(original), '1000', { durationDays: 6 }),
    });
    const changed = rowsOf(out).filter((line, i) => line !== LINES[i] && line !== '');
    expect(changed).toEqual([LINES[13]?.replace('\t37\t37\t', '\t48\t37\t')]);
  });

  it('adds an activity and its link under new ids and removes one with what points at it', () => {
    const original = utf8(LINES);
    const was = readXer(original);
    const added: FileActivity = {
      ...first(was.activities),
      key: 'new-1',
      code: 'A2000',
      name: 'Slab\twith a tab',
      durationDays: 3,
    };
    const out = writeXer({
      original,
      programme: {
        ...was,
        activities: [first(was.activities), added],
        links: [{ predecessorKey: '1000', successorKey: 'new-1', type: 'SS', lagDays: -1 }],
      },
    });
    const read = readXer(out);
    expect(read.activities.map((a) => [a.key, a.code, a.name, a.durationDays])).toEqual([
      ['1000', 'A1000', 'Piling caf\u00e9', 5],
      ['1003', 'A2000', 'Slab with a tab', 3],
    ]);
    expect(read.links).toEqual([
      { predecessorKey: '1000', successorKey: '1003', type: 'SS', lagDays: -1 },
    ]);
    const lines = rowsOf(out);
    expect(lines).toContain('%R\t1\t1000\t5');
    expect(lines).not.toContain('%R\t2\t1001\t6');
    expect(lines).not.toContain('%R\t1\t1001\tnote');
    expect(lines).toContain('%R\t2\t1001\tproject note');
    expect(lines).toContain(LINES[15]);
    // The new row takes nothing of another's cost.
    expect(lines.find((line) => line.includes('A2000'))?.endsWith('\t')).toBe(true);
  });

  it('rewrites constraints, actuals, dates and a lag only when they change', () => {
    const original = utf8(LINES);
    const was = readXer(original);
    const out = writeXer({
      original,
      programme: {
        ...edit(edit(was, '1001', { startNoLaterThan: '2027-02-08' }), '1000', {
          actualStart: '2027-01-11',
          remainingDays: 2,
        }),
        mustFinishBy: '2027-06-01',
        links: was.links.map((link) => ({ ...link, lagDays: 3 })),
      },
      calculated: new Map([
        [
          '1000',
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
    const read = readXer(out);
    expect(read.mustFinishBy).toBe('2027-06-01');
    expect(read.links[0]?.lagDays).toBe(3);
    expect(read.activities[0]).toMatchObject({ actualStart: '2027-01-11', remainingDays: 2 });
    expect(read.activities[1]).toMatchObject({
      startNoEarlierThan: '2027-02-01',
      startNoLaterThan: '2027-02-08',
    });
    const first = rowsOf(out).find((line) => line.startsWith('%R\t1000'));
    expect(first).toContain('TK_Active');
    // The time of day the file had stays.
    expect(first).toContain('2027-01-12 07:30');
  });

  it('writes a changed calendar, and again the hours that depend on its day', () => {
    const original = utf8(LINES);
    const was = readXer(original);
    const now = {
      ...was,
      projectStart: '2027-01-05',
      dataDate: null,
      calendars: [{ ...first(was.calendars), name: 'Long days', hoursPerDay: 10, holidays: [] }],
    };
    const out = writeXer({
      original,
      programme: edit(now, '1000', {
        actualStart: '2027-01-05',
        actualFinish: '2027-01-08',
        kind: 'finish_milestone',
        durationDays: 0,
        wbsKey: null,
      }),
    });
    const read = readXer(out);
    expect(read.calendars[0]).toMatchObject({ name: 'Long days', hoursPerDay: 10, holidays: [] });
    expect(read).toMatchObject({ projectStart: '2027-01-05', dataDate: null });
    // 5 days of 10 hours: the other activity keeps its days.
    expect(read.activities[1]?.durationDays).toBe(5);
    expect(read.links[0]?.lagDays).toBe(2);
    expect(text(out)).toContain('TK_Complete');
    // The calendar no activity uses stays as it was, and is not added a second time.
    expect(rowsOf(out)).toContain(LINES[7]);
    expect(
      rowsOf(out).filter((line) => line.startsWith('%R\t1') && line.includes('Unused')),
    ).toHaveLength(1);
  });

  it('opens a table the file did not have', () => {
    const original = utf8(LINES.slice(0, 16).concat('%E'));
    const was = readXer(original);
    const out = writeXer({
      original,
      programme: {
        ...was,
        links: [{ predecessorKey: '1000', successorKey: '1001', type: 'FF', lagDays: 0 }],
      },
    });
    expect(readXer(out).links).toEqual([
      { predecessorKey: '1000', successorKey: '1001', type: 'FF', lagDays: 0 },
    ]);
    expect(rowsOf(out).at(-2)).toBe('%E');
  });

  it('builds a whole file from a programme that was not imported', () => {
    const programme: FileProgramme = {
      ...readXer(utf8(LINES)),
      projectStart: '2027-03-01',
      dataDate: null,
      calendars: [
        {
          key: 'cal-a',
          name: 'Six day',
          weekdaysOff: [7],
          holidays: ['2027-03-10'],
          extraWorkingDays: ['2027-03-07'],
          hoursPerDay: 10,
        },
      ],
      wbs: [
        { key: 'w-child', parentKey: 'w-root', code: 'C', name: 'Child' },
        { key: 'w-root', parentKey: null, code: 'R', name: 'Root' },
      ],
    };
    const one: FileActivity = {
      ...first(programme.activities),
      key: 'a',
      calendarKey: 'cal-a',
      wbsKey: 'w-child',
    };
    const built = writeXer({
      programme: { ...programme, activities: [one], links: [] },
    });
    const read = readXer(built);
    expect(read.calendars).toEqual([{ ...programme.calendars[0], key: '1' }]);
    expect(read.wbs).toEqual([
      { key: '1', parentKey: '2', code: 'C', name: 'Child' },
      { key: '2', parentKey: null, code: 'R', name: 'Root' },
    ]);
    expect(read.activities[0]).toMatchObject({ key: '1', code: 'A1000', durationDays: 5 });
    expect(text(built)).not.toContain('125000');
  });

  it('says so when the file cannot hold the programme', () => {
    const was = readXer(cp1252);
    const arabic = () =>
      writeXer({ original: cp1252, programme: edit(was, '1000', { name: '\u0635\u0628' }) });
    const threeLimits = () =>
      writeXer({
        original: cp1252,
        programme: edit(was, '1000', {
          startNoEarlierThan: '2027-01-11',
          startNoLaterThan: '2027-01-12',
          finishNoLaterThan: '2027-01-30',
        }),
      });
    const noCalendar = () =>
      writeXer({ original: cp1252, programme: edit(was, '1000', { calendarKey: 'nowhere' }) });
    const takenId = () =>
      writeXer({
        original: cp1252,
        programme: {
          ...was,
          activities: [...was.activities, { ...first(was.activities), key: '1002', code: 'X' }],
        },
      });
    for (const attempt of [arabic, threeLimits, noCalendar, takenId]) {
      expect(attempt).toThrow(ScheduleFileError);
    }
  });
});
