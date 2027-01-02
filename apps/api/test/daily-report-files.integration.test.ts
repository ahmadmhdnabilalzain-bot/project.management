// Files of a daily report: only the company a section belongs to adds to it, and only while the
// section and its report are still being written. Real sessions and a real object store.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dsr, dsrSchema } from '@pm/contracts';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  LOCATION,
  type Party,
  type SessionWorld,
  startSessionWorld,
} from './support/daily-report-session.js';

const TODAY = dubaiDateOf(new Date());
const PHOTO = { filename: 'slab.jpg', contentType: 'image/jpeg', sizeBytes: 1000 };
const LINE = {
  disciplineCode: 'CIV',
  clientId: '7f0b7c1e-2c7a-4d6e-9a2f-6f3f0a4b9c11',
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description: 'Level two.',
  lang: 'en',
};
/** The compiler, the other writer, a company with no section and the consultant. */
const WHO: readonly Party[] = ['engineer', 'sectionWriter', 'otherContractor', 'resident'];

const CLOSED = 'ATTACHMENT_RECORD_CLOSED';
/** No record for them: a company with no part in the draft, or a role that adds nothing to it. */
const UNKNOWN = 'REFERENCE_INVALID';

let w: SessionWorld;
let reportId: string;
let own: string;
let theirs: string;

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const read = async (): Promise<Dsr> =>
  dsr(await w.call('engineer', 'GET', `daily-reports/${reportId}`));

/** What each party is answered when it asks to add a photo to that section. */
const slots = async (recordId: string): Promise<string[]> => {
  const answered: string[] = [];
  for (const who of WHO) {
    const body = { recordType: 'dsr_section', recordId, ...PHOTO };
    const got = await w.call(who, 'POST', 'attachments', body);
    answered.push(got.statusCode === 201 ? 'slot' : got.json<{ code: string }>().code);
  }
  return answered;
};

beforeAll(async () => {
  w = await startSessionWorld({ bucket: 'pm-report-files' });
  const opened = dsr(await w.call('engineer', 'PUT', `daily-reports/by-key/${TODAY}`, {}));
  reportId = opened.id;
  own = opened.sections[0]?.id ?? '';
  dsr(await w.call('engineer', 'POST', `dsr-sections/${own}/work-lines`, LINE));
  const withSection = dsr(
    await w.call('engineer', 'POST', `daily-reports/${reportId}/sections`, {
      organisationId: w.members.sectionWriter.organisationId,
    }),
  );
  theirs = withSection.sections.find((section) => !section.isCompilerSection)?.id ?? '';
  dsr(await w.call('sectionWriter', 'POST', `dsr-sections/${theirs}/work-lines`, LINE));
});

afterAll(async () => {
  await w.stop();
});

/** What each party is answered when it asks which files that section holds. */
const lists = async (recordId: string): Promise<number[]> => {
  const path = `attachments?recordType=dsr_section&recordId=${recordId}`;
  const answered: number[] = [];
  for (const who of WHO) answered.push((await w.call(who, 'GET', path)).statusCode);
  return answered;
};

describe('a file of a daily report', () => {
  it('is added by the company of the section and no other', async () => {
    // A draft is nothing to a company with no part in it: it finds no record.
    expect(await slots(own)).toEqual(['slot', CLOSED, UNKNOWN, UNKNOWN]);
    expect(await slots(theirs)).toEqual([UNKNOWN, 'slot', UNKNOWN, UNKNOWN]);
  });

  it('is seen on a draft by the companies that write in the report', async () => {
    expect(await lists(own)).toEqual([200, 200, 404, 404]);
  });

  it('is named as evidence only for a line of its own section', async () => {
    const body = { recordType: 'dsr_section', recordId: own, ...PHOTO };
    const slot = await w.call('engineer', 'POST', 'attachments', body);
    const attachmentId = slot.json<{ attachment: { id: string } }>().attachment.id;
    const other = (await read()).sections.find((section) => section.id === theirs)?.workLines[0];
    const named = await w.call('engineer', 'POST', `dsr-sections/${own}/evidence`, {
      attachmentId,
      workLineId: other?.id,
    });

    expect([
      named.statusCode,
      named.json<{ errors: { path: string }[] }>().errors[0]?.path,
    ]).toEqual([400, 'body.workLineId']);
  });

  it('is not named as evidence for a line of a discipline the person does not write', async () => {
    dsr(
      await w.call('manager', 'POST', `dsr-sections/${own}/work-lines`, {
        ...LINE,
        clientId: '5b0e9b52-9d5c-4a53-8a7e-0d1c3a2b4c5d',
        disciplineCode: 'MEP',
      }),
    );
    const body = { recordType: 'dsr_section', recordId: own, ...PHOTO };
    const slot = await w.call('engineer', 'POST', 'attachments', body);
    const attachmentId = slot.json<{ attachment: { id: string } }>().attachment.id;
    const mechanical = (await read()).sections
      .find((section) => section.id === own)
      ?.workLines.find((line) => line.disciplineCode === 'MEP');
    const named = await w.call('engineer', 'POST', `dsr-sections/${own}/evidence`, {
      attachmentId,
      workLineId: mechanical?.id,
    });

    expect([mechanical?.disciplineCode, named.statusCode]).toEqual(['MEP', 403]);
  });

  it('is refused once the section is sent, to its own company too', async () => {
    const before = (await read()).sections.find((section) => section.id === theirs);
    const path = `dsr-sections/${theirs}/submit`;
    dsr(await w.call('sectionWriter', 'POST', path, undefined, before?.rowVersion));

    expect(await slots(theirs)).toEqual([UNKNOWN, CLOSED, UNKNOWN, UNKNOWN]);
    expect((await slots(own))[0]).toBe('slot');
  });

  it('is refused once the report is sent', async () => {
    const current = await read();
    const stated = dsr(
      await w.call(
        'engineer',
        'PATCH',
        `daily-reports/${reportId}`,
        { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 3 }] },
        current.rowVersion,
      ),
    );
    const weather = {
      typed: {
        minTempC: 20,
        maxTempC: 28,
        maxHumidityPct: null,
        maxWindKmh: null,
        rainMm: null,
        events: [],
        reason: 'Seen on site.',
      },
    };
    const path = `daily-reports/${reportId}/weather`;
    const weathered = dsr(await w.call('engineer', 'PUT', path, weather, stated.rowVersion));
    const send = `daily-reports/${reportId}/submit`;
    dsr(await w.call('engineer', 'POST', send, undefined, weathered.rowVersion));

    expect((await slots(own))[0]).toBe(CLOSED);
    expect((await slots(theirs))[1]).toBe(CLOSED);
    expect(await slots(own)).not.toContain('slot');
  });

  it('is seen by every party that may read the sent report', async () => {
    expect(await lists(own)).toEqual([200, 200, 200, 200]);
  });
});
