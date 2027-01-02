// The blockers a company met that day (design 03 sections 2.9 and 3.1, `dsr_blocker_links`), with
// real sessions and the real register: a link shows a blocker only to who may see it there.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dsr, dsrSchema } from '@pm/contracts';
import { lockReport } from '../src/modules/site/reports/report-lock.js';
import { ReportRepository } from '../src/modules/site/reports/report.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import type { Database } from '../src/platform/database/database.js';
import {
  LOCATION,
  type Party,
  PROJECT,
  type SessionWorld,
  startSessionWorld,
  TENANT,
} from './support/daily-report-session.js';

const TODAY = dubaiDateOf(new Date());
const LINE = { locationId: LOCATION, workTypeText: 'Blockwork', description: 'Level 6.' };

let w: SessionWorld;
let database: Database;
let report: Dsr;
let own: string;
let theirs: string;
/** Between the main contractor and the lead consultant: no other contractor may see it. */
let blockerId: string;

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};
const read = async (who: Party) => dsr(await w.call(who, 'GET', `daily-reports/${report.id}`));
const sectionIn = (seen: Dsr, id: string) => {
  const section = seen.sections.find((one) => one.id === id);
  if (section === undefined) throw new Error('no such section');
  return section;
};
const linksSeenBy = async (who: Party, id = own) => sectionIn(await read(who), id).blockerLinks;
const pathOf = (section: string) => `dsr-sections/${section}/blocker-links`;
const add = (who: Party, section: string, body: object) =>
  w.call(who, 'POST', pathOf(section), body);
const refusedFor = (response: { json: () => unknown }) =>
  (response.json() as { errors?: { path: string; message: string }[] }).errors?.[0];
const asOrg = (organisationId: string, statement: ReturnType<typeof sql>) =>
  database.withScope({ tenantId: TENANT, projectId: PROJECT, partyOrgId: organisationId }, (tx) =>
    tx.execute(statement),
  );

beforeAll(async () => {
  w = await startSessionWorld();
  database = w.fixture.createAppDatabase(1);
  const raised = await w.call('manager', 'POST', 'blockers', {
    clientId: randomUUID(),
    blockedOrgId: w.members.manager.organisationId,
    blockingOrgId: w.members.designLead.organisationId,
    locationId: LOCATION,
    reasonCategory: 'information_missing',
    titleEn: 'Slab opening drawing is missing',
    neededBy: dubaiDateOf(new Date(Date.now() + 7 * 86_400_000)),
    impactLevel: 'high',
    source: { kind: 'daily_log' },
  });
  expect(raised.statusCode, raised.body).toBe(201);
  blockerId = raised.json<{ blockerId: string }>().blockerId;
  report = dsr(await w.call('manager', 'PUT', `daily-reports/by-key/${TODAY}`, {}));
  own = report.sections[0]?.id ?? '';
  const opened = dsr(
    await w.call('manager', 'POST', `daily-reports/${report.id}/sections`, {
      organisationId: w.members.sectionWriter.organisationId,
    }),
  );
  theirs = opened.sections.find((section) => !section.isCompilerSection)?.id ?? '';
});

afterAll(async () => {
  await w.stop();
});

describe('a link to a blocker', () => {
  it('is recorded once for one client id, with what the day cost', async () => {
    const request = {
      clientId: randomUUID(),
      blockerId,
      role: 'encountered',
      hoursLost: 2.5,
      crewIdleCount: 6,
      note: 'Masons moved to level five.',
    };

    const added = await add('manager', own, request);
    const replayed = await add('manager', own, request);

    expect([added.statusCode, replayed.statusCode]).toEqual([201, 200]);
    expect(await linksSeenBy('manager')).toEqual([
      expect.objectContaining({ ...request, lang: 'en', rowVersion: 1 }),
    ]);
  });

  it('shows the blocker to nobody who may not see it in the register', async () => {
    const seen = await linksSeenBy('sectionWriter');

    expect(seen).toEqual([expect.objectContaining({ blockerId: null, hoursLost: 2.5 })]);
    expect((await linksSeenBy('engineer'))[0]?.blockerId).toBe(blockerId);
  });

  it.each([
    ['a blocker that is not there', 'manager', () => own, () => randomUUID()],
    ['a blocker the writer may not see', 'sectionWriter', () => theirs, () => blockerId],
  ] as const)('is refused for %s, in the same words', async (_what, who, section, target) => {
    const response = await add(who, section(), { blockerId: target(), role: 'encountered' });

    expect(response.statusCode, response.body).toBe(400);
    expect(refusedFor(response)).toEqual({
      path: 'body.blockerId',
      message: 'not a blocker you can see',
    });
  });

  it('is one per blocker and role in a section', async () => {
    const twice = await add('manager', own, { blockerId, role: 'encountered' });
    const other = await add('manager', own, { blockerId, role: 'still_blocked' });

    expect([twice.statusCode, refusedFor(twice)?.message, other.statusCode]).toEqual([
      400,
      'the section links this blocker already',
      201,
    ]);
  });

  it.each([['another company', () => w.members.sectionWriter.organisationId]])(
    'is not changed by %s, which the database holds',
    async (_who, organisationId) => {
      const changed = await asOrg(
        organisationId(),
        sql`update dsr_blocker_links set hours_lost = 9 where section_id = ${own}`,
      );

      expect(changed.rowCount).toBe(0);
    },
  );

  it.each([
    [
      'for another company',
      'row-level security',
      () => w.members.sectionWriter.organisationId,
      'x',
    ],
    [
      'with an empty note',
      'dsr_blocker_links_note_text',
      () => w.members.manager.organisationId,
      ' ',
    ],
  ])('is not written %s, which the database holds', async (_what, held, owner, note) => {
    const write = asOrg(
      w.members.manager.organisationId,
      sql`insert into dsr_blocker_links
            (tenant_id, project_id, section_id, owner_org_id, blocker_id, role, note, lang)
          values (${TENANT}, ${PROJECT}, ${own}, ${owner()}, ${randomUUID()}, 'cleared', ${note},
                  'en')`,
    );

    await expect(write).rejects.toMatchObject({
      cause: { message: expect.stringContaining(held) as string },
    });
  });

  it('is rewritten and removed on the version read, and may then be made again', async () => {
    const [first, second] = await linksSeenBy('manager');
    const path = `${pathOf(own)}/${first?.id ?? ''}`;

    const stale = await w.call('manager', 'PUT', path, { hoursLost: 3 }, 9);
    const updated = dsr(await w.call('manager', 'PUT', path, { hoursLost: 3 }, 1));
    const other = `${pathOf(own)}/${second?.id ?? ''}`;
    const removed = dsr(await w.call('manager', 'DELETE', other, undefined, 1));
    const again = await add('manager', own, { blockerId, role: 'still_blocked' });

    expect([stale.statusCode, again.statusCode]).toEqual([409, 201]);
    expect(sectionIn(updated, own).blockerLinks[0]).toMatchObject({ hoursLost: 3, note: null });
    expect(sectionIn(removed, own).blockerLinks).toHaveLength(1);
  });

  it('of a section the report goes without is read by that company only', async () => {
    const theirBlocker = await w.call('sectionWriter', 'POST', 'blockers', {
      clientId: randomUUID(),
      blockedOrgId: w.members.sectionWriter.organisationId,
      blockingOrgId: w.members.manager.organisationId,
      locationId: LOCATION,
      reasonCategory: 'preceding_work',
      titleEn: 'Screed is not cured',
      neededBy: dubaiDateOf(new Date(Date.now() + 7 * 86_400_000)),
      impactLevel: 'low',
      source: { kind: 'daily_log' },
    });
    const id = theirBlocker.json<{ blockerId: string }>().blockerId;
    expect((await add('sectionWriter', theirs, { blockerId: id, role: 'raised' })).statusCode).toBe(
      201,
    );

    dsr(
      await w.call('manager', 'POST', `daily-reports/${report.id}/sections/not-reporting`, {
        organisationId: w.members.sectionWriter.organisationId,
        reason: 'Did not hand in by the cut-off.',
      }),
    );

    expect(await linksSeenBy('manager', theirs)).toEqual([]);
    expect(await linksSeenBy('sectionWriter', theirs)).toHaveLength(1);
  });
});

describe('a link of a locked report', () => {
  beforeAll(async () => {
    dsr(await w.call('manager', 'POST', `dsr-sections/${own}/work-lines`, LINE));
    let current = await read('manager');
    const patch = async (method: 'PATCH' | 'PUT', path: string, body: object) => {
      current = dsr(await w.call('manager', method, path, body, current.rowVersion));
    };
    await patch('PATCH', `daily-reports/${report.id}`, {
      siteStatus: 'working',
      typedManpower: [{ tradeCode: 'mason', headcount: 7 }],
    });
    await patch('PUT', `daily-reports/${report.id}/weather`, {
      typed: {
        minTempC: 18,
        maxTempC: 27,
        maxHumidityPct: null,
        maxWindKmh: null,
        rainMm: null,
        events: [],
        reason: 'Read on site.',
      },
    });
    const sent = await w.call(
      'manager',
      'POST',
      `daily-reports/${report.id}/submit`,
      undefined,
      current.rowVersion,
    );
    expect(sent.statusCode, sent.body).toBe(201);
    const client = await w.fixture.adminPool.connect();
    try {
      // The clock is wound past the lock day, which only a test may do.
      await client.query('set session_replication_role = replica');
      await client.query(
        `update daily_site_reports set lock_due_at = now() - interval '1 minute' where id = $1`,
        [report.id],
      );
      await client.query('reset session_replication_role');
    } finally {
      client.release();
    }
    const deps = { database, reports: new ReportRepository(), audit: new AuditWriter() };
    const due = {
      tenantId: TENANT,
      projectId: PROJECT,
      reportId: report.id,
      ownerOrgId: w.members.manager.organisationId,
    };
    expect(await lockReport(deps, due, new Date())).toBe(true);
  });

  it('is amended beside the locked value', async () => {
    const before = await read('manager');
    const id = sectionIn(before, own).blockerLinks[0]?.id ?? '';

    const amended = dsr(
      await w.call('manager', 'POST', `daily-reports/${report.id}/amendments`, {
        sectionId: own,
        reason: 'Read from the gang sheet.',
        blockerLinks: [{ linkId: id, crewIdleCount: 8 }],
      }),
    );

    expect(amended.amendments.at(-1)?.changes).toEqual([
      { target: 'blocker_link', id, field: 'crewIdleCount', before: null, after: 8 },
    ]);
    expect(amended.lockedHash).toBe(before.lockedHash);
    expect(sectionIn(amended, own).blockerLinks[0]?.blockerId).toBe(blockerId);
  });
});
