// Who may correct a locked report, and what a correction leaves behind. Real sessions.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dsr, dsrSchema } from '@pm/contracts';
import { lockReport } from '../src/modules/site/reports/report-lock.js';
import { ReportRepository } from '../src/modules/site/reports/report.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  type Caller,
  LOCATION,
  PROJECT,
  type SessionWorld,
  startSessionWorld,
  TENANT,
} from './support/daily-report-session.js';

const TODAY = dubaiDateOf(new Date());
const line = (description: string) => ({
  clientId: randomUUID(),
  disciplineCode: 'CIV',
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description,
  lang: 'en',
});

let w: SessionWorld;
/** Limited to their own records; writes a line in a report the manager opened. */
let foreman: Caller;
let manager: Caller;
let report: Dsr;
let own: string;

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const read = async () => dsr(await manager('GET', `daily-reports/${report.id}`));

const lineId = (description: string) => {
  const found = report.sections
    .flatMap((section) => section.workLines)
    .find((one) => one.description === description);
  if (found === undefined) throw new Error(`No line ${description}.`);
  return found.id;
};

const amend = (who: Caller, fields: object) =>
  who('POST', `daily-reports/${report.id}/amendments`, {
    sectionId: own,
    reason: 'Read from the gang sheet.',
    ...fields,
  });

const correction = (description: string, text: string) => ({
  workLines: [{ lineId: lineId(description), description: text }],
});

const participation = async (status: 'active' | 'suspended') => {
  await w.fixture.adminPool.query(
    `update participants set status = $2 where organisation_id = $1`,
    [w.members.manager.organisationId, status],
  );
};

const audited = async () => {
  const { rows } = await w.fixture.adminPool.query<{ actor_id: string }>(
    `select actor_id from audit_event
      where record_id = $1 and action = 'daily_report.amend' order by occurred_at`,
    [report.id],
  );
  return rows.map((row) => row.actor_id);
};

/** Winds the clock past the lock day, which only a test may do, and locks the report. */
async function lockNow(): Promise<void> {
  const client = await w.fixture.adminPool.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query(
      `update daily_site_reports set lock_due_at = now() - interval '1 minute' where id = $1`,
      [report.id],
    );
    await client.query('reset session_replication_role');
  } finally {
    client.release();
  }
  const deps = {
    database: w.fixture.createAppDatabase(1),
    reports: new ReportRepository(),
    audit: new AuditWriter(),
  };
  const due = {
    tenantId: TENANT,
    projectId: PROJECT,
    reportId: report.id,
    ownerOrgId: w.members.manager.organisationId,
  };
  expect(await lockReport(deps, due, new Date())).toBe(true);
}

beforeAll(async () => {
  w = await startSessionWorld();
  foreman = await w.join('manager', 'foreman');
  manager = (...request) => w.call('manager', ...request);
  const opened = dsr(await manager('PUT', `daily-reports/by-key/${TODAY}`, {}));
  own = opened.sections[0]?.id ?? '';
  dsr(await foreman('POST', `dsr-sections/${own}/work-lines`, line('Foreman wrote.')));
  dsr(await manager('POST', `dsr-sections/${own}/work-lines`, line('Manager wrote.')));
  const asked = dsr(
    await manager('POST', `daily-reports/${opened.id}/sections`, {
      organisationId: w.members.sectionWriter.organisationId,
    }),
  );
  const theirs = asked.sections.find((section) => !section.isCompilerSection);
  const writer: Caller = (...request) => w.call('sectionWriter', ...request);
  dsr(await writer('POST', `dsr-sections/${theirs?.id ?? ''}/work-lines`, line('Theirs.')));
  report = dsr(await manager('GET', `daily-reports/${opened.id}`));
  const waiting = report.sections.find((section) => !section.isCompilerSection);
  dsr(
    await writer('POST', `dsr-sections/${theirs?.id ?? ''}/submit`, undefined, waiting?.rowVersion),
  );
  const current = await read();
  const stated = dsr(
    await manager(
      'PATCH',
      `daily-reports/${opened.id}`,
      { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 3 }] },
      current.rowVersion,
    ),
  );
  const weathered = dsr(
    await manager(
      'PUT',
      `daily-reports/${opened.id}/weather`,
      {
        typed: {
          minTempC: 22,
          maxTempC: 31,
          maxHumidityPct: null,
          maxWindKmh: null,
          rainMm: null,
          events: [],
          reason: 'Seen on site.',
        },
      },
      stated.rowVersion,
    ),
  );
  dsr(await manager('POST', `daily-reports/${opened.id}/submit`, undefined, weathered.rowVersion));
  await lockNow();
  report = await read();
}, 300_000);

afterAll(async () => {
  await w.stop();
});

describe('a person limited to their own records, after the lock', () => {
  it('corrects their own line in a report another person opened', async () => {
    const response = await amend(foreman, correction('Foreman wrote.', 'Foreman corrected.'));

    expect(response.statusCode, response.body).toBe(201);
  });

  it('corrects no line another person wrote', async () => {
    const response = await amend(foreman, correction('Manager wrote.', 'Not theirs.'));

    expect(response.statusCode, response.body).toBe(403);
  });

  it('does not correct the header of a report another person opened', async () => {
    const response = await amend(foreman, { header: { summaryText: 'Poured.' } });

    expect(response.statusCode, response.body).toBe(403);
  });
});

describe('a correction', () => {
  it('is on the audit trail with who made it', async () => {
    const before = await audited();

    const response = await amend(manager, correction('Manager wrote.', 'Manager corrected.'));

    expect(response.statusCode, response.body).toBe(201);
    expect(await audited()).toEqual([...before, w.members.manager.userId]);
  });

  it('is refused while the company is suspended on the project', async () => {
    const before = await audited();
    await participation('suspended');
    try {
      const response = await amend(manager, correction('Manager wrote.', 'Too late.'));

      expect(response.statusCode, response.body).toBe(403);
    } finally {
      await participation('active');
    }
    expect(await audited()).toEqual(before);
  });

  it('waits for whoever holds the report, so that two never take one number', async () => {
    const client = await w.fixture.adminPool.connect();
    let answered = false;
    try {
      await client.query('begin');
      // `no key update` leaves the foreign key check of an amendment free, but not the lock.
      await client.query('select 1 from daily_site_reports where id = $1 for no key update', [
        report.id,
      ]);
      const pending = amend(manager, correction('Manager wrote.', 'After the wait.')).then(
        (response) => {
          answered = true;
          return response;
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 1500));

      expect(answered).toBe(false);

      await client.query('commit');
      expect((await pending).statusCode).toBe(201);
    } finally {
      client.release();
    }
  });
});
