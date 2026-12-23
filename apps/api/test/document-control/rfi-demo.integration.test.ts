/** The demo requests for information (M02-9a): those of the seed file, raised as a user would. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEMO_RFIS, seedDemoRfis } from '../../src/modules/document-control/rfis/demo-seed.js';
import { RfiRepository } from '../../src/modules/document-control/rfis/rfi.repository.js';
import { RfiService } from '../../src/modules/document-control/rfis/rfi.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../../src/platform/calendar/civil-date.js';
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
  status: string;
  addressed_company: string;
  critical_path: boolean;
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

const STATE_OF: Record<string, string> = { open: 'open', answered: 'answered', closed: 'closed' };

describe('the demo requests for information', () => {
  it('are those of the seed file', () => {
    expect(
      DEMO_RFIS.map(({ key, subject, state, addressedCompany, blocked }) => ({
        id: key,
        subject,
        status: state,
        addressed_company: addressedCompany,
        critical_path: blocked !== undefined,
      })),
    ).toEqual(
      yaml.rfis.map(({ id, subject, status, addressed_company, critical_path }) => ({
        id,
        subject,
        status,
        addressed_company,
        critical_path,
      })),
    );
  });

  it('stand where the seed file puts them, and a second run adds nothing', async () => {
    await seed();
    const first = await stored();
    await seed();

    expect(await stored()).toEqual(first);
    expect(
      first.map(({ subject, state, critical_path, answers }) => ({
        subject,
        state,
        critical_path,
        answers,
      })),
    ).toEqual(
      [...yaml.rfis]
        .sort((a, b) => a.subject.localeCompare(b.subject))
        .map((rfi) => ({
          subject: rfi.subject,
          state: STATE_OF[rfi.status],
          critical_path: rfi.critical_path,
          answers: rfi.status === 'open' ? 0 : 1,
        })),
    );
  });

  it('have one that is already late, as the day it was raised says', async () => {
    const late = (await stored()).filter(
      (rfi) => rfi.state === 'open' && rfi.due_on < dubaiDateOf(today),
    );

    expect(late.map((rfi) => rfi.subject)).toEqual([
      'Ceiling height conflict with HVAC duct, corridor L7',
    ]);
    expect((late[0]?.due_on ?? '') >= addDays(dubaiDateOf(today), -15)).toBe(true);
  });
});
