/** Files that state something the reader must not guess at: each is read fully or refused. */
import { decodeXer } from './decode.js';
import { describe, expect, it, vi } from 'vitest';
import { FILE_LIMITS } from './limits.js';
import { readXer } from './xer/read.js';
import { XerDocument } from './xer/document.js';
import { writeXer } from './xer/write.js';
import { ARABIC, ARABIC_1256, bytesOf, refusal, utf8 } from '../test/refusal.js';

interface Xer {
  readonly taskFields?: string;
  readonly tasks?: readonly string[];
  readonly linkFields?: string;
  readonly links?: readonly string[];
  readonly calendars?: readonly string[];
  readonly extra?: readonly string[];
}

const TASK_FIELDS =
  'task_id\tproj_id\tclndr_id\ttask_code\ttask_name\ttask_type\ttarget_drtn_hr_cnt';
const task = (id: string, code = `C${id}`, name = 'Work', hours = '40'): string =>
  [id, '1', '10', code, name, 'TT_Task', hours].join('\t');

const xer = (given: Xer = {}): string =>
  [
    'ERMHDR\t19.12\t2027-01-01',
    '%T\tPROJECT',
    '%F\tproj_id\tplan_start_date',
    '%R\t1\t2027-01-04 08:00',
    '%T\tCALENDAR',
    '%F\tclndr_id\tclndr_name\tday_hr_cnt\tclndr_data',
    ...(given.calendars ?? ['10\tSite\t8\t']).map((row) => `%R\t${row}`),
    '%T\tTASK',
    `%F\t${given.taskFields ?? TASK_FIELDS}`,
    ...(given.tasks ?? [task('1'), task('2')]).map((row) => `%R\t${row}`),
    '%T\tTASKPRED',
    `%F\t${given.linkFields ?? 'task_pred_id\ttask_id\tpred_task_id\tpred_type\tlag_hr_cnt'}`,
    ...(given.links ?? []).map((row) => `%R\t${row}`),
    ...(given.extra ?? []),
    '%E',
    '',
  ].join('\r\n');

const SAMPLE_TASKS = ['1', '2'];

describe('an XER that cannot be read faithfully', () => {
  it.each([
    ['a task id twice', { tasks: [task('1', 'A'), task('1', 'B')] }, 'task_id'],
    ['a calendar id twice', { calendars: ['10\tA\t8\t', '10\tB\t8\t'] }, 'clndr_id'],
    ['the same link twice', { links: ['7\t2\t1\tPR_FS\t0', '8\t2\t1\tPR_FS\t8'] }, 'pred_task_id'],
  ])('refuses %s', (_name, given, field) => {
    const error = refusal(() => readXer(utf8(xer(given))));
    expect(error.code).toBe('FILE_ROW_INVALID');
    expect(error.faults.map((fault) => fault.field)).toContain(field);
  });

  it('names a row by its number when its id is not a number', () => {
    const error = refusal(() =>
      readXer(utf8(xer({ tasks: [task('1'), task('AED 900000', 'X', 'Work', 'abc')] }))),
    );
    expect(error.faults[0]).toMatchObject({ table: 'TASK', ref: '2' });
    expect(JSON.stringify(error.faults)).not.toContain('900000');
  });

  it('does not repeat the name of a table it does not know', () => {
    const extra = ['%T\tPAY_900000', '%F\ta\tb', '%R\tonly-one'];
    const programme = readXer(utf8(xer({ extra })));
    // A table nobody reads is not checked, and nothing of it is kept.
    expect(programme.activities).toHaveLength(SAMPLE_TASKS.length);
    const wrong = xer({ tasks: ['1\t1'] });
    expect(refusal(() => readXer(utf8(wrong))).faults[0]?.table).toBe('TASK');
  });

  it.each([
    ['a duration', { tasks: [task('1', 'A', 'W', '999999999')] }],
    ['a lag', { links: ['7\t2\t1\tPR_FS\t999999999'] }],
    ['a lead', { links: ['7\t2\t1\tPR_FS\t-999999999'] }],
  ])('refuses %s beyond 20 000 days', (_name, given) => {
    expect(refusal(() => readXer(utf8(xer(given)))).code).toBe('FILE_ROW_INVALID');
  });

  it('refuses more activities than the limit', () => {
    const tasks = Array.from({ length: FILE_LIMITS.activities + 1 }, (_, i) => task(String(i + 1)));
    expect(refusal(() => readXer(utf8(xer({ tasks })))).code).toBe('FILE_TOO_LARGE');
  });

  it('refuses more rows than the limit, also in a table it does not read', () => {
    const extra = [
      '%T\tTASKRSRC',
      '%F\ta',
      ...Array.from({ length: FILE_LIMITS.rows }, () => '%R\t1'),
    ];
    expect(refusal(() => readXer(utf8(xer({ extra })))).code).toBe('FILE_TOO_LARGE');
  });

  it('refuses a row with more fields than the limit', () => {
    const tasks = [`1${'\t'.repeat(FILE_LIMITS.columns + 1)}`];
    expect(refusal(() => readXer(utf8(xer({ tasks })))).code).toBe('FILE_TOO_LARGE');
  });
});

describe('the code page of an XER', () => {
  const arabicFile = bytesOf(xer({ tasks: [task('1', 'A', ARABIC_1256)] }));

  it('is told apart from the western one and said', () => {
    const programme = readXer(arabicFile);
    expect(programme.activities[0]?.name).toBe(ARABIC);
    expect(programme.warnings).toContainEqual({ code: 'NOT_UTF8', ref: 'windows-1256' });
  });

  it('is refused when it cannot be told', () => {
    // Two accented letters side by side: neither western text nor Arabic words.
    const unclear = bytesOf(xer({ tasks: [task('1', 'A', 'x \u00e0\u00e9 x')] }));
    expect(refusal(() => readXer(unclear)).code).toBe('FILE_ENCODING_UNKNOWN');
  });

  it('can be named by the caller', () => {
    const programme = readXer(arabicFile, { codePage: 'windows-1256' });
    expect(programme.activities[0]?.name).toBe(ARABIC);
  });

  it('is the one new text is written in', () => {
    const was = readXer(arabicFile);
    const renamed = {
      ...was,
      activities: was.activities.map((a) => ({ ...a, name: `${ARABIC} ${ARABIC}` })),
    };
    const written = writeXer({ original: arabicFile, programme: renamed });
    expect(readXer(written).activities[0]?.name).toBe(`${ARABIC} ${ARABIC}`);
    expect(Buffer.from(written).toString('latin1')).toContain(`${ARABIC_1256} ${ARABIC_1256}`);
  });

  it('is not invented for a file that holds none', () => {
    const plain = utf8(xer());
    const was = readXer(plain);
    const renamed = { ...was, activities: was.activities.map((a) => ({ ...a, name: ARABIC })) };
    const error = refusal(() => writeXer({ original: plain, programme: renamed }));
    expect(error.code).toBe('FILE_CANNOT_HOLD');
  });
});

describe('an edit the XER has no column for', () => {
  it.each([
    ['an actual start', { actualStart: '2027-01-05' }],
    ['a constraint', { startNoEarlierThan: '2027-01-11' }],
  ])('is refused, not dropped: %s', (_name, change) => {
    const original = utf8(xer());
    const was = readXer(original);
    const programme = {
      ...was,
      activities: was.activities.map((a) => (a.key === '1' ? { ...a, ...change } : a)),
    };
    expect(refusal(() => writeXer({ original, programme })).code).toBe('FILE_CANNOT_HOLD');
  });

  it('is refused for a new row too', () => {
    const original = utf8(xer());
    const was = readXer(original);
    const added = was.activities
      .slice(0, 1)
      .map((a) => ({ ...a, key: 'new', code: 'NEW', actualStart: '2027-01-05' }));
    const programme = { ...was, activities: [...was.activities, ...added] };
    expect(refusal(() => writeXer({ original, programme })).code).toBe('FILE_CANNOT_HOLD');
  });

  it('is refused for the lag of a new link', () => {
    const original = utf8(xer({ linkFields: 'task_pred_id\ttask_id\tpred_task_id\tpred_type' }));
    const was = readXer(original);
    const link = { predecessorKey: '1', successorKey: '2', type: 'FS', lagDays: 3 } as const;
    const programme = { ...was, links: [link] };
    expect(refusal(() => writeXer({ original, programme })).code).toBe('FILE_CANNOT_HOLD');
  });

  it('leaves the file as it was when only calculated dates have no column', () => {
    const original = utf8(xer());
    const calculated = new Map([
      [
        '1',
        {
          earlyStart: '2027-01-04',
          earlyFinish: '2027-01-08',
          lateStart: null,
          lateFinish: null,
          totalFloatDays: 0,
        },
      ],
    ]);
    const written = writeXer({ original, programme: readXer(original), calculated });
    expect(written).toEqual(Buffer.from(original));
  });
});

describe('an XER made to cost memory', () => {
  const padded = (): Uint8Array => utf8(xer() + '\r\n'.repeat(FILE_LIMITS.lines));

  it('is refused by the reader before its lines are split', () => {
    expect(refusal(() => readXer(padded())).code).toBe('FILE_TOO_LARGE');
  });

  it('is refused by the writer too, which keeps every line', () => {
    const programme = readXer(utf8(xer()));

    expect(refusal(() => writeXer({ original: padded(), programme })).code).toBe('FILE_TOO_LARGE');
  });

  it('is refused by the document itself, before it holds one line', () => {
    expect(refusal(() => new XerDocument(padded())).code).toBe('FILE_TOO_LARGE');
  });

  it('has only its table, field and row lines split, whatever else holds tabs', () => {
    const junk = 'junk' + '\t'.repeat(1000);
    const original = utf8(`${xer()}${junk}\r\n`);
    const split = vi.spyOn(String.prototype, 'split');

    const document = new XerDocument(original);

    const splitLines = split.mock.contexts.map(String);
    split.mockRestore();
    expect(splitLines.length).toBeGreaterThan(0);
    expect(splitLines.filter((line) => !/^%[TFR]/.test(line))).toEqual([]);
    expect(Buffer.from(document.toBytes())).toEqual(Buffer.from(original));
  });

  it('may not hold more links than the limit', () => {
    const links = Array.from({ length: FILE_LIMITS.links + 1 }, (_, n) => `${n}\t2\t1\tPR_FS\t0`);

    expect(refusal(() => readXer(utf8(xer({ links })))).code).toBe('FILE_TOO_LARGE');
  });
});

describe('the code page of Arabic text with punctuation', () => {
  const ascii = (text: string) => [...Buffer.from(text, 'latin1')];
  /** "قطاع" in windows-1256. */
  const SECTOR = [0xde, 0xd8, 0xc7, 0xda];
  const decoded = (bytes: number[]) => decodeXer(Uint8Array.from(bytes));

  it.each([
    ['an_en_dash', 0x96],
    ['a_degree_sign', 0xb0],
    ['a_curly_quote', 0x93],
    ['a_no_break_space', 0xa0],
  ])('is_told_when_the_name_holds_%s', (_, mark) => {
    const file = decoded([...SECTOR, mark, ...SECTOR, ...ascii(' 45'), mark]);

    expect(file.codePage).toBe('windows-1256');
    expect(file.text).toContain('قطاع');
  });

  it('is_not_taken_for_western_for_one_Arabic_letter_by_itself', () => {
    // "Block أ", which windows-1252 would read as "Block Ã".
    expect(() => decoded([...ascii('Block '), 0xc3])).toThrow(
      expect.objectContaining({ code: 'FILE_ENCODING_UNKNOWN' }) as Error,
    );
  });

  it('stays_western_for_accented_words_with_the_same_punctuation', () => {
    const bytes = [...ascii('Caf'), 0xe9, 0x96, 0x93, ...ascii('45'), 0xb0, 0x94, 0xa0];

    expect(decoded([...bytes, ...ascii(' '), 0xc9, ...ascii('tage')]).codePage).toBe(
      'windows-1252',
    );
  });
});
