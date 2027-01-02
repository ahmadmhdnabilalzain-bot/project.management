/** Files that state something the reader must not guess at: each is read fully or refused. */
import { SaxesParser } from 'saxes';
import { describe, expect, it, vi } from 'vitest';
import { FILE_LIMITS } from './limits.js';
import { readMspXml } from './msp/read.js';
import { writeMspXml } from './msp/write.js';
import { ARABIC, ARABIC_1256, bytesOf, refusal, utf8 } from '../test/refusal.js';

const xmlTask = (uid: string, more = ''): string =>
  `<Task><UID>${uid}</UID><Name>Work</Name><OutlineLevel>1</OutlineLevel>` +
  `<Duration>PT40H0M0S</Duration>${more}</Task>`;

interface Msp {
  readonly tasks?: string;
  readonly calendars?: string;
  readonly declaration?: string;
}

const calendar = (inner = '', uid = '1'): string =>
  `<Calendar><UID>${uid}</UID><Name>Site</Name>${inner}</Calendar>`;

const xml = (given: Msp = {}): string =>
  `${given.declaration ?? '<?xml version="1.0" encoding="UTF-8"?>'}<Project>` +
  '<StartDate>2027-01-04T08:00:00</StartDate><CalendarUID>1</CalendarUID>' +
  `<Calendars>${given.calendars ?? calendar()}</Calendars>` +
  `<Tasks>${given.tasks ?? xmlTask('1') + xmlTask('2')}</Tasks></Project>`;

const exception = (inner: string): string =>
  `<Exceptions><Exception>${inner}<DayWorking>0</DayWorking></Exception></Exceptions>`;
const period = (from: string, to: string): string =>
  `<TimePeriod><FromDate>${from}T00:00:00</FromDate><ToDate>${to}T23:59:00</ToDate></TimePeriod>`;

const holidaysOf = (inner: string): readonly string[] =>
  readMspXml(utf8(xml({ calendars: calendar(exception(inner)) }))).calendars[0]?.holidays ?? [];

describe('a recurring exception of a Project calendar', () => {
  const THREE_YEARS = period('2027-12-02', '2029-12-02');

  it('is one day a year, not every day of its period', () => {
    const yearly = '<Type>2</Type><Month>11</Month><MonthDay>2</MonthDay>';
    expect(holidaysOf(`${THREE_YEARS}<Occurrences>3</Occurrences>${yearly}`)).toEqual([
      '2027-12-02',
      '2028-12-02',
      '2029-12-02',
    ]);
  });

  it('stops at its number of occurrences, every Period days', () => {
    const daily = '<Type>1</Type><Period>2</Period><Occurrences>3</Occurrences>';
    expect(holidaysOf(`${period('2027-03-01', '2027-03-31')}${daily}`)).toEqual([
      '2027-03-01',
      '2027-03-03',
      '2027-03-05',
    ]);
  });

  it.each([
    ['weekly', '<Type>6</Type><Period>1</Period>'],
    ['by position in a month', '<Type>5</Type>'],
    ['a period without a type', '<Period>2</Period>'],
    [
      'a yearly day that is not the first day of its period',
      '<Type>2</Type><MonthDay>9</MonthDay>',
    ],
  ])('is refused when it is %s', (_name, recurrence) => {
    const error = refusal(() => holidaysOf(`${THREE_YEARS}${recurrence}`));
    expect(error.code).toBe('FILE_ROW_INVALID');
  });
});

describe('what expanding the exceptions of a calendar may cost', () => {
  const tooLarge = (calendars: string): string =>
    refusal(() => readMspXml(utf8(xml({ calendars })))).code;

  it('is charged for every year looked at, not only for the days kept', () => {
    const once = exception(
      `${period('1900-01-01', '2199-12-31')}<Type>2</Type><Occurrences>1</Occurrences>`,
    ).replace(/<\/?Exceptions>/g, '');
    const repeats = Math.ceil(FILE_LIMITS.calendarDates / 300) + 1;
    expect(tooLarge(calendar(`<Exceptions>${once.repeat(repeats)}</Exceptions>`))).toBe(
      'FILE_TOO_LARGE',
    );
  });

  it('has one limit for the whole file too', () => {
    const full = exception(period('2000-01-01', '2010-01-01'));
    const count = Math.ceil(FILE_LIMITS.calendarDatesInFile / 3654) + 1;
    const calendars = Array.from({ length: count }, (_, i) => calendar(full, String(i + 1)));
    expect(tooLarge(calendars.join(''))).toBe('FILE_TOO_LARGE');
  });
});

describe('a Project XML that cannot be read faithfully', () => {
  const link = (type = '1', more = ''): string =>
    `<PredecessorLink><PredecessorUID>1</PredecessorUID><Type>${type}</Type>` +
    `<LinkLag>4800</LinkLag>${more}</PredecessorLink>`;

  it.each([
    ['a task UID twice', { tasks: xmlTask('1') + xmlTask('1') }, 'UID'],
    ['a calendar UID twice', { calendars: calendar() + calendar() }, 'UID'],
    ['the same link twice', { tasks: xmlTask('1') + xmlTask('2', link() + link()) }, 'Type'],
    [
      'a lag in percent',
      { tasks: xmlTask('1') + xmlTask('2', link('1', '<LagFormat>19</LagFormat>')) },
      'LagFormat',
    ],
    [
      'a lag in elapsed days',
      { tasks: xmlTask('1') + xmlTask('2', link('1', '<LagFormat>8</LagFormat>')) },
      'LagFormat',
    ],
    [
      'a duration that says nothing',
      { tasks: xmlTask('1').replace('PT40H0M0S', 'PT') },
      'Duration',
    ],
    [
      'a duration beyond 20 000 days',
      { tasks: xmlTask('1').replace('PT40H', 'PT999999999H') },
      'Duration',
    ],
    [
      'a lag beyond 20 000 days',
      { tasks: xmlTask('1') + xmlTask('2', link().replace('4800', '999999999999')) },
      'LinkLag',
    ],
  ])('refuses %s', (_name, given, field) => {
    const error = refusal(() => readMspXml(utf8(xml(given))));
    expect(error.code).toBe('FILE_ROW_INVALID');
    expect(error.faults.map((fault) => fault.field)).toContain(field);
  });

  it('reads the code page its declaration names', () => {
    const declared = xml({
      declaration: '<?xml version="1.0" encoding="windows-1256"?>',
      tasks: xmlTask('1').replace('Work', ARABIC_1256),
    });
    expect(readMspXml(bytesOf(declared)).activities[0]?.name).toBe(ARABIC);
  });

  it('refuses a declaration that names a code page it cannot read', () => {
    const declared = xml({ declaration: '<?xml version="1.0" encoding="shift_jis"?>' });
    expect(refusal(() => readMspXml(utf8(declared))).code).toBe('FILE_ENCODING_UNKNOWN');
  });

  it('refuses bytes that are not what the declaration says', () => {
    const wrong = bytesOf(xml({ tasks: xmlTask('1').replace('Work', ARABIC_1256) }));
    expect(refusal(() => readMspXml(wrong)).code).toBe('FILE_ENCODING_UNKNOWN');
  });

  it('refuses more activities than the limit', () => {
    const tasks = Array.from({ length: FILE_LIMITS.activities + 1 }, (_, i) =>
      xmlTask(String(i + 1)),
    ).join('');
    expect(refusal(() => readMspXml(utf8(xml({ tasks })))).code).toBe('FILE_TOO_LARGE');
  });

  it('writes a finished task as complete', () => {
    const original = utf8(xml({ tasks: xmlTask('1', '<PercentComplete>40</PercentComplete>') }));
    const was = readMspXml(original);
    const programme = {
      ...was,
      activities: was.activities.map((a) => ({
        ...a,
        actualStart: '2027-01-04',
        actualFinish: '2027-01-08',
      })),
    };
    const { bytes } = writeMspXml({ original, programme });
    const written = Buffer.from(bytes).toString('utf8');
    expect(written).toContain('<PercentComplete>100</PercentComplete>');
    expect(written).toContain('<RemainingDuration>PT0H0M0S</RemainingDuration>');
  });
});

describe('what Project holds and the programme cannot', () => {
  const pred = (uid: string): string =>
    `<PredecessorLink><PredecessorUID>${uid}</PredecessorUID><Type>1</Type></PredecessorLink>`;
  const read = (tasks: string) => readMspXml(utf8(xml({ tasks })));

  it('says so for every link onto a summary task, which has no bar to hold it', () => {
    const summary =
      '<Task><UID>3</UID><Name>Phase</Name><OutlineLevel>1</OutlineLevel><Summary>1</Summary>' +
      `${pred('1')}${pred('2')}</Task>`;

    const { links, warnings } = read(xmlTask('1') + xmlTask('2') + summary);

    expect(links).toEqual([]);
    expect(warnings).toEqual([
      { code: 'LINK_SKIPPED', ref: '3' },
      { code: 'LINK_SKIPPED', ref: '3' },
    ]);
  });

  it('leaves out an inactive task and its links, says so, and writes it back untouched', () => {
    const tasks = xmlTask('1') + xmlTask('2', `<Active>0</Active>${pred('1')}`);
    const original = utf8(xml({ tasks }));

    const programme = readMspXml(original);

    expect(programme.activities.map((activity) => activity.key)).toEqual(['1']);
    expect(programme.warnings).toContainEqual({ code: 'ACTIVITY_SKIPPED', ref: '2' });
    expect(programme.warnings.filter((warning) => warning.code === 'LINK_SKIPPED')).toEqual([
      { code: 'LINK_SKIPPED', ref: '2' },
    ]);
    expect(writeMspXml({ original, programme }).bytes).toEqual(Buffer.from(original));
  });

  // Formats 8 and 40 are elapsed days, certain and estimated: PT168H is a week, not 21 days.
  it.each(['8', '40'])(
    'reads an elapsed duration (format %s) as calendar days, and says so',
    (f) => {
      const cure =
        '<Task><UID>1</UID><Name>Cure</Name><OutlineLevel>1</OutlineLevel>' +
        `<Duration>PT168H0M0S</Duration><DurationFormat>${f}</DurationFormat></Task>`;

      const { activities, warnings } = read(cure);

      expect(activities[0]?.durationDays).toBe(7);
      expect(warnings).toContainEqual({ code: 'DURATION_ELAPSED', ref: '1' });
    },
  );

  it('writes a changed elapsed duration back as working days, not as elapsed ones', () => {
    const cure =
      '<Task><UID>1</UID><Name>Cure</Name><OutlineLevel>1</OutlineLevel>' +
      '<Duration>PT168H0M0S</Duration><DurationFormat>8</DurationFormat></Task>';
    const original = utf8(xml({ tasks: cure }));
    const was = readMspXml(original);
    const programme = {
      ...was,
      activities: was.activities.map((activity) => ({ ...activity, durationDays: 9 })),
    };

    const again = readMspXml(writeMspXml({ original, programme }).bytes);

    expect(again.activities[0]?.durationDays).toBe(9);
    expect(again.warnings.map((warning) => warning.code)).not.toContain('DURATION_ELAPSED');
  });

  it('writes the remaining duration of a converted task in working days too', () => {
    const cure =
      '<Task><UID>1</UID><Name>Cure</Name><OutlineLevel>1</OutlineLevel>' +
      '<Duration>PT168H0M0S</Duration><DurationFormat>8</DurationFormat>' +
      '<ActualStart>2027-01-04T08:00:00</ActualStart>' +
      '<RemainingDuration>PT96H0M0S</RemainingDuration></Task>';
    const original = utf8(xml({ tasks: cure }));
    const was = readMspXml(original);
    const programme = {
      ...was,
      activities: was.activities.map((activity) => ({ ...activity, durationDays: 9 })),
    };

    const again = readMspXml(writeMspXml({ original, programme }).bytes);

    expect(again.activities[0]).toMatchObject({ durationDays: 9, remainingDays: 4 });
  });

  it('parses the file it writes back once, however many kinds of edit it makes', () => {
    const original = utf8(xml({ tasks: xmlTask('1') + xmlTask('2') }));
    const was = readMspXml(original);
    const programme = {
      ...was,
      projectStart: '2027-01-11',
      dataDate: '2027-01-12',
      activities: was.activities.slice(0, 1),
      calendars: was.calendars.map((calendar) => ({ ...calendar, name: 'Changed' })),
    };
    const parse = vi.spyOn(SaxesParser.prototype, 'write');

    const { bytes } = writeMspXml({ original, programme });

    const whole = parse.mock.calls.filter(
      ([chunk]) => typeof chunk === 'string' && chunk.length > original.length / 2,
    );
    parse.mockRestore();
    // Once to read what the file holds, once to find where each value stands.
    expect(whole).toHaveLength(2);
    expect(readMspXml(bytes)).toMatchObject({
      projectStart: '2027-01-11',
      dataDate: '2027-01-12',
      activities: [{ key: '1' }],
      calendars: [{ name: 'Changed' }],
    });
  });

  it('refuses more elements than the limit before it holds them', () => {
    const padded = xml({ tasks: '<a/>'.repeat(FILE_LIMITS.elements + 1) });

    expect(refusal(() => readMspXml(utf8(padded))).code).toBe('FILE_TOO_LARGE');
    // A million and a half elements take a slow machine longer than the usual five seconds.
  }, 30_000);
});
