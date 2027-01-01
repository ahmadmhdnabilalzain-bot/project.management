import { describe, expect, it } from 'vitest';
import { type ColumnMapping, DeviceFileError, readDeviceFile } from './device-file.js';

const MAPPING: ColumnMapping = {
  columns: { person: 'Badge', record: 'No', time: 'Punch', direction: 'Way' },
  timeFormat: 'day-month-year',
  timeZone: 'Asia/Dubai',
  directionValues: { in: 'IN', out: 'OUT' },
};
const HEADER = 'No,Badge,Punch,Way';
const file = (...rows: string[]) => [HEADER, ...rows].join('\r\n');

/** The fault and the line a file is refused for. */
function refusal(text: string, mapping: ColumnMapping = MAPPING): unknown {
  try {
    readDeviceFile(text, mapping);
  } catch (error) {
    if (error instanceof DeviceFileError) return { code: error.code, line: error.line };
    throw error;
  }
  throw new Error('the file was accepted');
}

describe('a file of a terminal', () => {
  it('is read row by row, by the names of its columns', () => {
    const rows = readDeviceFile(
      file('7,B-001,02/03/2026 07:15,IN', '8,B-002,02/03/2026 07:16:30,out'),
      MAPPING,
    );

    expect(rows).toEqual([
      {
        line: 2,
        externalPersonId: 'B-001',
        recordNumber: 7,
        deviceTime: new Date('2026-03-02T03:15:00.000Z'),
        direction: 'in',
        confidence: null,
      },
      {
        line: 3,
        externalPersonId: 'B-002',
        recordNumber: 8,
        deviceTime: new Date('2026-03-02T03:16:30.000Z'),
        direction: 'out',
        confidence: null,
      },
    ]);
  });

  it('counts a Dubai night as the day before in UTC', () => {
    const [row] = readDeviceFile(file('1,B,02/03/2026 00:30,IN'), MAPPING);

    expect(row?.deviceTime.toISOString()).toBe('2026-03-01T20:30:00.000Z');
  });

  it.each([
    ['year-month-day', '2026-03-02 07:15'],
    ['day-month-year', '02/03/2026 07:15'],
    ['month-day-year', '03/02/2026 07:15'],
  ] as const)('reads the %s order it is told, and no other', (timeFormat, time) => {
    const [row] = readDeviceFile(file(`1,B,${time},IN`), {
      ...MAPPING,
      timeFormat,
      timeZone: 'UTC',
    });

    expect(row?.deviceTime.toISOString()).toBe('2026-03-02T07:15:00.000Z');
  });

  it('reads a confidence from its column when the mapping names one', () => {
    const mapping = { ...MAPPING, columns: { ...MAPPING.columns, confidence: 'Score' } };

    const [row] = readDeviceFile(`${HEADER},Score\n1,B,02/03/2026 07:15,IN,0.93`, mapping);

    expect(row?.confidence).toBe(0.93);
    expect(refusal(`${HEADER},Score\n1,B,02/03/2026 07:15,IN,93`, mapping)).toEqual({
      code: 'CONFIDENCE',
      line: 2,
    });
  });

  it.each([
    [
      'a column of the mapping is not there',
      'No,Badge,Punch\n1,B,02/03/2026 07:15',
      'COLUMN_MISSING',
      1,
    ],
    ['a column is there twice', `${HEADER},Way\n1,B,02/03/2026 07:15,IN,IN`, 'COLUMN_TWICE', 1],
    ['there is no row', HEADER, 'EMPTY', undefined],
    ['a row is short', file('1,B,02/03/2026 07:15'), 'ROW_SHAPE', 2],
    ['a quote is never closed', file('1,"B,02/03/2026 07:15,IN'), 'QUOTING', 2],
    ['a person is written as a name', file('1,Ali Hassan,02/03/2026 07:15,IN'), 'PERSON', 2],
    ['nobody is named', file('1, ,02/03/2026 07:15,IN'), 'PERSON', 2],
    ['a name is too long', file(`1,${'x'.repeat(65)},02/03/2026 07:15,IN`), 'PERSON', 2],
    ['the record number is no number', file('A,B,02/03/2026 07:15,IN'), 'RECORD_NUMBER', 2],
    ['the record number is nought', file('0,B,02/03/2026 07:15,IN'), 'RECORD_NUMBER', 2],
    [
      'a record number comes twice',
      file('1,B,02/03/2026 07:15,IN', '1,C,02/03/2026 07:16,IN'),
      'RECORD_NUMBER_TWICE',
      3,
    ],
    ['the day does not exist', file('1,B,30/02/2026 07:15,IN'), 'TIME', 2],
    ['the hour does not exist', file('1,B,02/03/2026 24:00,IN'), 'TIME', 2],
    ['the time has no clock', file('1,B,02/03/2026,IN'), 'TIME', 2],
    ['the year is before attendance', file('1,B,02/03/1999 07:15,IN'), 'TIME', 2],
    ['the direction is not one of the two', file('1,B,02/03/2026 07:15,BOTH'), 'DIRECTION', 2],
  ])('is refused whole when %s', (_, text, code, line) => {
    expect(refusal(text)).toEqual({ code, line });
  });

  it('is refused when it holds more rows than one import takes', () => {
    const rows = Array.from(
      { length: 5_001 },
      (_, at) => `${String(at + 1)},B,02/03/2026 07:15,IN`,
    );

    expect(refusal(file(...rows))).toEqual({ code: 'TOO_MANY_ROWS', line: undefined });
  });
});
