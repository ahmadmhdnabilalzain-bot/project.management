/** Files written out by hand; the expected days are counted on a calendar. */
import { describe, expect, it } from 'vitest';
import { ScheduleFileError } from '../errors.js';
import { FILE_LIMITS } from '../limits.js';
import { readXer } from './read.js';

const shift = '(0||0(s|08:00|f|16:00)())';
const week = [1, 2, 3, 4, 5, 6, 7]
  // Saturday (7) and Sunday (1) off.
  .map((day) => `(0||${day}()(${day === 1 || day === 7 ? '' : shift}))`)
  .join('\x7f\x7f');
// 46388 is 2027-01-01 (a holiday); 46389, Saturday the 2nd, is worked.
const DATA = `(0||CalendarData()((0||DaysOfWeek()(${week}))(0||VIEW(ShowTotal|N)())(0||Exceptions()((0||0(d|46388)())(0||1(d|46389)(${shift}))))))`;

type Table = [name: string, fields: string[], ...rows: string[][]];

const file = (...tables: Table[]): Uint8Array =>
  new TextEncoder().encode(
    [
      'ERMHDR\t19.12\t2027-01-01',
      ...tables.flatMap(([name, fields, ...rows]) => [
        `%T\t${name}`,
        `%F\t${fields.join('\t')}`,
        ...rows.map((row) => `%R\t${row.join('\t')}`),
      ]),
      '%E',
      '',
    ].join('\r\n'),
  );

const PROJECT: Table = [
  'PROJECT',
  ['proj_id', 'plan_start_date', 'last_recalc_date', 'plan_end_date'],
  ['1', '2027-01-04 08:00', '2027-01-11 08:00', '2027-03-01 17:00'],
];
const CALENDAR: Table = [
  'CALENDAR',
  ['clndr_id', 'clndr_name', 'day_hr_cnt', 'clndr_data'],
  ['10', 'Five day', '8', DATA],
];
const WBS: Table = [
  'PROJWBS',
  ['wbs_id', 'proj_id', 'parent_wbs_id', 'wbs_short_name', 'wbs_name'],
  ['100', '1', '', 'TWR', 'Tower'],
  ['101', '1', '100', 'STR', 'Structure'],
];
const TASK_FIELDS = [
  'task_id',
  'proj_id',
  'wbs_id',
  'clndr_id',
  'task_code',
  'task_name',
  'task_type',
  'target_drtn_hr_cnt',
  'remain_drtn_hr_cnt',
  'act_start_date',
  'act_end_date',
  'cstr_type',
  'cstr_date',
];
const task = (id: string, code: string, type: string, more: Record<string, string> = {}) => {
  const values: Record<string, string> = {
    task_id: id,
    proj_id: '1',
    wbs_id: '101',
    clndr_id: '10',
    task_code: code,
    task_name: `Work ${code}`,
    task_type: type,
    target_drtn_hr_cnt: '40',
    remain_drtn_hr_cnt: '40',
    ...more,
  };
  return TASK_FIELDS.map((field) => values[field] ?? '');
};
const PRED_FIELDS = ['task_pred_id', 'task_id', 'pred_task_id', 'pred_type', 'lag_hr_cnt'];

const GOOD = file(
  PROJECT,
  CALENDAR,
  WBS,
  [
    'TASK',
    TASK_FIELDS,
    task('1000', 'A1000', 'TT_Task', {
      act_start_date: '2027-01-04 08:00',
      remain_drtn_hr_cnt: '20',
    }),
    task('1001', 'A1001', 'TT_FinMile', { cstr_type: 'CS_MEOB', cstr_date: '2027-02-01 17:00' }),
    task('1002', 'A1002', 'TT_LOE'),
    task('1003', 'A1003', 'TT_Task', {
      cstr_type: 'CS_MANDSTART',
      cstr_date: '2027-01-18 08:00',
    }),
  ],
  [
    'TASKPRED',
    PRED_FIELDS,
    ['1', '1001', '1000', 'PR_FS', '16'],
    ['2', '1003', '1000', 'PR_SS', '-12'],
    ['3', '1001', '1002', 'PR_FS', '0'],
  ],
);

const refusal = (bytes: Uint8Array): ScheduleFileError => {
  try {
    readXer(bytes);
  } catch (error) {
    if (error instanceof ScheduleFileError) return error;
    throw error;
  }
  throw new Error('not refused');
};

describe('reading an XER export', () => {
  const programme = readXer(GOOD);

  it('reads the project dates, the WBS and the used calendar', () => {
    expect(programme).toMatchObject({
      projectStart: '2027-01-04',
      dataDate: '2027-01-11',
      mustFinishBy: '2027-03-01',
    });
    expect(programme.wbs.map((node) => [node.code, node.parentKey])).toEqual([
      ['TWR', null],
      ['STR', '100'],
    ]);
    expect(programme.calendars).toEqual([
      {
        key: '10',
        name: 'Five day',
        hoursPerDay: 8,
        weekdaysOff: [6, 7],
        holidays: ['2027-01-01'],
        extraWorkingDays: ['2027-01-02'],
      },
    ]);
  });

  it('reads activities in days of their calendar', () => {
    const [started, milestone, mandatory] = programme.activities;
    expect(started).toMatchObject({
      code: 'A1000',
      durationDays: 5,
      actualStart: '2027-01-04',
      remainingDays: 3,
    });
    expect(milestone).toMatchObject({
      kind: 'finish_milestone',
      durationDays: 0,
      remainingDays: null,
      finishNoLaterThan: '2027-02-01',
    });
    expect(mandatory).toMatchObject({
      startNoEarlierThan: '2027-01-18',
      startNoLaterThan: '2027-01-18',
    });
    expect(programme.activities).toHaveLength(3);
  });

  it('reads links with their lags and says what it changed', () => {
    expect(programme.links).toEqual([
      { predecessorKey: '1000', successorKey: '1001', type: 'FS', lagDays: 2 },
      { predecessorKey: '1000', successorKey: '1003', type: 'SS', lagDays: -2 },
    ]);
    expect(programme.warnings).toEqual([
      { code: 'DURATION_ROUNDED', ref: 'A1000' },
      { code: 'ACTIVITY_SKIPPED', ref: 'A1002' },
      { code: 'CONSTRAINT_SOFTENED', ref: 'A1003' },
      { code: 'LAG_ROUNDED', ref: 'A1003' },
      { code: 'LINK_SKIPPED', ref: '3' },
    ]);
  });
});

describe('refusing a file', () => {
  it('refuses what is not an export, is too large or has no or two projects', () => {
    expect(refusal(new TextEncoder().encode('PK\x03\x04')).code).toBe('FILE_NOT_RECOGNISED');
    expect(refusal(new Uint8Array(FILE_LIMITS.bytes + 1)).code).toBe('FILE_TOO_LARGE');
    expect(refusal(file(CALENDAR)).code).toBe('FILE_NO_PROJECT');
    const two: Table = ['PROJECT', ['proj_id'], ['1'], ['2']];
    expect(refusal(file(two)).code).toBe('FILE_SEVERAL_PROJECTS');
  });

  it('names every faulty row and field without repeating a value', () => {
    const error = refusal(
      file(PROJECT, CALENDAR, [
        'TASK',
        TASK_FIELDS,
        task('1', 'A', 'TT_Task', { target_drtn_hr_cnt: 'ALERT(1)' }),
        task('2', 'B', 'TT_Task', { act_start_date: '2027-02-30 08:00' }),
        ['short', 'row'],
      ]),
    );
    expect(error.code).toBe('FILE_ROW_INVALID');
    expect(error.faults).toEqual([
      { table: 'TASK', ref: '3', field: '*' },
      { table: 'TASK', ref: '1', field: 'target_drtn_hr_cnt' },
      { table: 'TASK', ref: '2', field: 'act_start_date' },
    ]);
    expect(JSON.stringify([error.message, error.faults])).not.toContain('ALERT');
  });

  it('stops collecting faults at the limit', () => {
    const rows = Array.from({ length: 150 }, () => ['x']);
    expect(refusal(file(['TASK', ['a', 'b'], ...rows])).faults).toHaveLength(FILE_LIMITS.faults);
  });

  it('refuses a calendar that does not close or nests without end', () => {
    for (const data of ['(0||CalendarData()(', '(0||a()('.repeat(5000)]) {
      const broken: Table = ['CALENDAR', ['clndr_id', 'clndr_data'], ['10', data]];
      expect(refusal(file(PROJECT, broken)).code).toBe('FILE_MALFORMED');
    }
  });

  it('keeps a field named __proto__ as a field', () => {
    expect(() => readXer(file(PROJECT, ['TASK', ['__proto__', 'proj_id'], ['x', '1']]))).toThrow(
      ScheduleFileError,
    );
    expect(({} as Record<string, unknown>)['proj_id']).toBeUndefined();
  });

  it('says when the file is not UTF-8', () => {
    const bytes = file(PROJECT, CALENDAR, ['TASK', TASK_FIELDS, task('1', 'A', 'TT_Task')]);
    const text = new TextDecoder().decode(bytes).replace('Work A', 'Work é');
    const latin = Uint8Array.from(text, (character) => character.charCodeAt(0));
    const programme = readXer(latin);
    expect(programme.warnings).toContainEqual({ code: 'NOT_UTF8', ref: 'windows-1252' });
    expect(programme.activities[0]?.name).toBe('Work é');
  });
});

describe('the odd corners of an export', () => {
  const oneTask = (more: Record<string, string> = {}): Table => [
    'TASK',
    TASK_FIELDS,
    task('1', 'A', 'TT_Task', more),
  ];

  it('gives a calendar without data the usual week, and says so', () => {
    const bare: Table = ['CALENDAR', ['clndr_id'], ['10']];
    const programme = readXer(file(PROJECT, bare, oneTask()));
    expect(programme.calendars[0]).toMatchObject({ weekdaysOff: [6, 7], hoursPerDay: 8 });
    expect(programme.warnings).toContainEqual({ code: 'CALENDAR_DEFAULTED', ref: '10' });
  });

  it('keeps no data date that is not after the start, and no constraint it cannot read', () => {
    const early: Table = [
      'PROJECT',
      ['proj_id', 'plan_start_date', 'last_recalc_date', 'export_flag'],
      ['1', '2027-01-04 08:00', '2027-01-04 08:00', 'Y'],
      ['2', '', '', 'N'],
    ];
    const programme = readXer(
      file(early, CALENDAR, oneTask({ cstr_type: 'CS_ALAP', act_end_date: '2027-01-04 17:00' })),
    );
    expect(programme.dataDate).toBeNull();
    expect(programme.mustFinishBy).toBeNull();
    expect(programme.warnings).toContainEqual({ code: 'CONSTRAINT_UNSUPPORTED', ref: 'A' });
  });

  it.each([
    ['task_type', { task_type: 'TT_Other' }],
    ['clndr_id', { clndr_id: '99' }],
    ['task_code', { task_code: '' }],
    ['task_id', { task_id: '' }],
    ['target_drtn_hr_cnt', { target_drtn_hr_cnt: '-8' }],
  ])('names a faulty %s', (field, more) => {
    const error = refusal(file(PROJECT, CALENDAR, oneTask(more)));
    expect(error.faults.map((fault) => fault.field)).toContain(field);
  });

  it('names faulty hours, a week without work and a project without a start', () => {
    const idle = DATA.replaceAll(shift, '');
    const bad: Table = ['CALENDAR', ['clndr_id', 'day_hr_cnt', 'clndr_data'], ['10', '25', idle]];
    expect(refusal(file(PROJECT, bad)).faults.map((fault) => fault.field)).toEqual([
      'day_hr_cnt',
      'clndr_data',
    ]);
    const unstarted: Table = ['PROJECT', ['proj_id'], ['1']];
    expect(refusal(file(unstarted)).faults).toEqual([
      { table: 'PROJECT', ref: '1', field: 'plan_start_date' },
    ]);
  });

  it('names a faulty link', () => {
    const links: Table = ['TASKPRED', PRED_FIELDS, ['1', '1', '1', 'PR_XX', 'soon']];
    const error = refusal(file(PROJECT, CALENDAR, oneTask(), links));
    expect(error.faults.map((fault) => fault.field)).toEqual(['pred_type', 'lag_hr_cnt']);
  });

  it.each([
    '(0||CalendarData()())',
    '(0||CalendarData()((0||DaysOfWeek()((0||x()())))))',
    '(0||CalendarData()((0||DaysOfWeek()())(0||Exceptions()((0||0(d|x)())))))',
  ])('refuses the calendar data %s', (data) => {
    const broken: Table = ['CALENDAR', ['clndr_id', 'clndr_data'], ['10', data]];
    expect(refusal(file(PROJECT, broken)).code).toBe('FILE_MALFORMED');
  });

  it('refuses a table with too many fields', () => {
    const wide = Array.from({ length: FILE_LIMITS.columns + 1 }, (_, i) => `f${i}`);
    expect(refusal(file(['TASK', wide])).code).toBe('FILE_TOO_LARGE');
  });
});

describe('hostile and small values', () => {
  const withData = (data: string): Table => ['CALENDAR', ['clndr_id', 'clndr_data'], ['10', data]];

  it('reads a long run of blanks in linear time and refuses a longer one', () => {
    const blanks = ' '.repeat(FILE_LIMITS.calendarText - 10);
    const started = performance.now();
    expect(refusal(file(PROJECT, withData(`(${blanks}x`))).code).toBe('FILE_MALFORMED');
    expect(performance.now() - started).toBeLessThan(2000);
    const longer = 'x'.repeat(FILE_LIMITS.calendarText + 1);
    expect(refusal(file(PROJECT, withData(longer))).code).toBe('FILE_TOO_LARGE');
  });

  it('refuses too many calendars', () => {
    const rows = Array.from({ length: FILE_LIMITS.calendars + 1 }, (_, i) => [String(i), '']);
    const many: Table = ['CALENDAR', ['clndr_id', 'clndr_data'], ...rows];
    expect(refusal(file(PROJECT, many)).code).toBe('FILE_TOO_LARGE');
  });

  it.each(['constructor', '__proto__', 'toString'])('takes %s for no known type', (type) => {
    const tasks: Table = ['TASK', TASK_FIELDS, task('1', 'A', type)];
    expect(refusal(file(PROJECT, CALENDAR, tasks)).faults[0]?.field).toBe('task_type');
  });

  it('keeps work under one day as one day', () => {
    const tasks: Table = [
      'TASK',
      TASK_FIELDS,
      task('1', 'A', 'TT_Task', { target_drtn_hr_cnt: '2' }),
    ];
    expect(readXer(file(PROJECT, CALENDAR, tasks)).activities[0]?.durationDays).toBe(1);
  });
});
