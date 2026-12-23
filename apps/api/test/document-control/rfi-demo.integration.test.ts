/** The demo requests for information (M02-9a): those of the seed file, raised as a user would. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEMO_RFIS, seedDemoRfis } from '../../src/modules/document-control/rfis/demo-seed.js';
import { RfiRepository } from '../../src/modules/document-control/rfis/rfi.repository.js';
import { RfiService } from '../../src/modules/document-control/rfis/rfi.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../src/platform/calendar/civil-date.js';
import { defaultWorkingCalendar } from '../../src/platform/calendar/working-calendar.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  actors,
  fixture,
  silent,
  startSubmitFixtureWithoutChain,
} from './submittal-submit.fixture.js';

interface YamlRfi {
  id: string;
  subject: string;
  question: string;
  status: string;
  addressed_company: string;
  critical_path: boolean;
  raised_day: number;
  response_due_day: number;
  place: string;
  answer: string | null;
}

const yaml = parse(
  readFileSync(
    new URL('../../../../docs/design/demo-seed/03-documents-submittals-rfis.yaml', import.meta.url),
    'utf8',
  ),
) as { rfis: YamlRfi[] };

beforeAll(startSubmitFixtureWithoutChain);
afterAll(async () => {
  await fixture.stop();
});

const today = new Date();

function seed(): Promise<void> {
  const repository = new RfiRepository();
  return seedDemoRfis(
    {
      database: fixture.database,
      repository,
      serviceAt: (at) =>
        new RfiService({
          database: fixture.database,
          repository,
          grants: fixture.grants,
          numbering: new NumberingService({ debug: () => undefined }),
          audit: new AuditWriter(),
          outbox: new Outbox(),
          calendar: () => Promise.resolve(defaultWorkingCalendar()),
          clock: { now: () => at },
          logger: silent,
        }),
    },
    {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      raiser: actors.engineer,
      // One consultant stands for both companies the seed file asks.
      responders: new Map(DEMO_RFIS.map((rfi) => [rfi.addressedCompany, actors.resident])),
      today,
    },
  );
}

const stored = async () => {
  const { rows } = await fixture.postgres.adminPool.query<{
    subject: string;
    state: string;
    critical_path: boolean;
    due_on: string;
    ref: string;
    answers: number;
  }>(
    `select r.subject, r.state, r.critical_path, r.due_on::text, r.ref,
            count(e.id)::int as answers
       from rfis r left join rfi_entries e on e.rfi_id = r.id
      group by r.id order by r.subject`,
  );
  return rows;
};


describe('the demo requests for information', () => {
  it('are those of the seed file', () => {
    expect(
      DEMO_RFIS.map((rfi) => ({
        id: rfi.key,
        subject: rfi.subject,
        question: rfi.question,
        status: rfi.state,
        addressed_company: rfi.addressedCompany,
        critical_path: rfi.criticalPath === true,
        raised_day: rfi.raisedDay,
        response_due_day: rfi.dueDay,
        place: rfi.place,
        answer: rfi.answer ?? null,
      })),
    ).toEqual(
      yaml.rfis.map((rfi) => ({
        id: rfi.id,
        subject: rfi.subject,
        question: rfi.question,
        status: rfi.status,
        addressed_company: rfi.addressed_company,
        critical_path: rfi.critical_path,
        raised_day: rfi.raised_day,
        response_due_day: rfi.response_due_day,
        place: rfi.place,
        answer: rfi.status === 'open' ? null : rfi.answer,
      })),
    );
  });

  it('stand where the seed file puts them, and a second run adds nothing', async () => {
    await seed();
    const first = await stored();
    await seed();

    expect(await stored()).toEqual(first);
    const bySubject = (a: { subject: string }, b: { subject: string }) =>
      a.subject < b.subject ? -1 : 1;
    expect(
      first
        .map(({ subject, state, critical_path, answers }) => ({
          subject,
          state,
          critical_path,
          answers,
        }))
        .sort(bySubject),
    ).toEqual(
      yaml.rfis
        .map((rfi) => ({
          subject: rfi.subject,
          state: rfi.status,
          critical_path: rfi.critical_path,
          answers: rfi.status === 'open' ? 0 : 1,
        }))
        .sort(bySubject),
    );
  });

  it('have the late ones late, and the others still in time', async () => {
    const open = (await stored()).filter((rfi) => rfi.state === 'open');
    const late = open.filter((rfi) => rfi.due_on < dubaiDateOf(today)).map((rfi) => rfi.subject);
    const inFile = (test: (day: number) => boolean) =>
      yaml.rfis
        .filter((rfi) => rfi.status === 'open' && test(rfi.response_due_day))
        .map((rfi) => rfi.subject);

    // A day either side of today may move over a weekend, so those are not held to either.
    for (const subject of inFile((day) => day < -2)) expect(late).toContain(subject);
    for (const subject of inFile((day) => day > 0)) expect(late).not.toContain(subject);
    expect(late.length).toBeGreaterThan(0);
  });
});
