import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expiryWarningRun } from '../src/modules/staff-documents/expiry/expiry-warning.js';
import { expiryNotices } from '../src/platform/database/schema/index.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { recordingLogger } from './events/support.js';
import {
  type PersonDocumentFixture,
  startPersonDocumentFixture,
} from './support/person-document-fixture.js';

// The expiry warnings (M11-5a): who is warned of what, once for each step. The job runs as the
// application role, so row security is the one of production.

let fixture: PersonDocumentFixture;

beforeAll(async () => {
  fixture = await startPersonDocumentFixture();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const NOW = new Date('2026-06-01T08:00:00Z');

interface Event {
  readonly owner_org_id: string;
  readonly document_kind: string;
  readonly document_id: string;
  readonly state: string;
}

async function run(now = NOW, signal = new AbortController().signal, cursor?: string) {
  let kept = cursor;
  const state = {
    read: () => Promise.resolve(kept),
    write: (value: string | undefined) => {
      kept = value;
      return Promise.resolve();
    },
  };
  const summary = await expiryWarningRun({
    database: fixture.database,
    outbox: new Outbox(),
    logger: recordingLogger(),
    now: () => now,
  })({ signal, state });
  return { ...summary, cursor: kept };
}

/** The warnings written to the outbox about one document, oldest first. */
async function warningsOf(documentId: string): Promise<Event[]> {
  const { rows } = await fixture.postgres.adminPool.query<{ payload: Event }>(
    `select payload from outbox_event
      where event_type = 'compliance.expiry_alert_due.v1' and payload->>'document_id' = $1
      order by seq`,
    [documentId],
  );
  return rows.map((row) => row.payload);
}

async function passport(holder: string, expiryDate: string): Promise<string> {
  const id = await fixture.createDocument(holder, await fixture.person(holder), { expiryDate });
  await fixture.submitDocument(holder, id);
  return id;
}

/** A company with nobody yet to keep its papers. */
const unkeptCompany = () => fixture.company({ partyType: 'main_contractor' });

async function appoint(organisationId: string, role: string): Promise<string> {
  const userId = await fixture.member(organisationId);
  await fixture.postgres.adminPool.query(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, $2 from memberships where user_id = $1`,
    [userId, role],
  );
  return userId;
}

async function company(): Promise<string> {
  const id = await unkeptCompany();
  await appoint(id, 'hr_officer');
  return id;
}

/** The requests to appoint someone written about one company. */
const askedToAppoint = async (organisationId: string): Promise<unknown[]> =>
  (
    await fixture.postgres.adminPool.query<{ payload: unknown }>(
      `select payload from outbox_event
        where event_type = 'compliance.papers_unkept.v1' and payload->>'owner_org_id' = $1`,
      [organisationId],
    )
  ).rows;

describe('the expiry warnings', () => {
  it('warns the holder once for each step, however often it runs', async () => {
    const holder = await company();
    // 44 days ahead: a passport is warned at 180, 90, 60 and 30 days, so this is the 60.
    const id = await passport(holder, '2026-07-15');

    expect(await run()).toMatchObject({ failed: 0 });
    // Nothing is owed the second time, and finding that out is not a failure.
    expect(await run()).toMatchObject({ warnings: 0, failed: 0 });

    expect(await warningsOf(id)).toEqual([
      { owner_org_id: holder, document_kind: 'person', document_id: id, state: 'expiring' },
    ]);

    // 25 days before: the next step.
    await run(new Date('2026-06-20T08:00:00Z'));
    expect(await warningsOf(id)).toHaveLength(2);
  });

  it('says nothing of a paper further away than the first warning', async () => {
    const id = await passport(await company(), '2027-09-01');

    await run();

    expect(await warningsOf(id)).toEqual([]);
  });

  it('counts the expiry date as a valid day, and repeats weekly after it', async () => {
    const id = await passport(await company(), '2026-06-01');

    await run();
    await run(new Date('2026-06-02T08:00:00Z'));
    await run(new Date('2026-06-08T08:00:00Z'));

    expect((await warningsOf(id)).map((event) => event.state)).toEqual(['expiring', 'expired']);
  });

  it('takes the date in the UAE, not in UTC', async () => {
    const id = await passport(await company(), '2026-06-01');

    // 21:00 UTC on 1 June is already 2 June in the UAE.
    await run(new Date('2026-06-01T21:00:00Z'));

    expect((await warningsOf(id)).map((event) => event.state)).toEqual(['expired']);
  });

  it('warns of a company paper, and reads a trade licence date from the register', async () => {
    const holder = await company();
    await fixture.postgres.adminPool.query(
      `update organisations set trade_licence_no = $2, licence_expiry = '2026-06-20' where id = $1`,
      [holder, randomUUID()],
    );
    const own = await fixture.create(holder, holder, { expiryDate: '2026-06-10' });
    const licence = await fixture.create(holder, holder, {
      documentTypeId: fixture.typeId('O-TRADE'),
    });
    await fixture.submit(holder, own);
    await fixture.submit(holder, licence);

    await run();

    for (const id of [own, licence]) {
      expect(await warningsOf(id)).toMatchObject([{ document_kind: 'company' }]);
    }
  });

  it('chases neither a draft, a renewed paper nor a person who has left', async () => {
    const holder = await company();
    const person = await fixture.person(holder);
    const draft = await fixture.createDocument(holder, person, { expiryDate: '2026-06-10' });
    const old = await passport(holder, '2026-06-10');
    // The renewal, whose own date is far away.
    const personOfOld = (await fixture.readDocument(old))?.personId ?? '';
    const renewal = await fixture.createDocument(holder, personOfOld, {
      supersedesId: old,
      expiryDate: '2031-01-01',
    });
    await fixture.submitDocument(holder, renewal);
    const leaver = await passport(holder, '2026-06-10');
    await fixture.postgres.adminPool.query(
      `update person_record set status = 'offboarded', offboarded_at = now(), end_of_service_at = now()
        where id = (select person_id from person_document where id = $1)`,
      [leaver],
    );

    await run();

    for (const id of [draft, old, leaver]) expect(await warningsOf(id)).toEqual([]);
  });

  it('chases a company paper only once it is submitted and until it is renewed', async () => {
    const holder = await company();
    const draft = await fixture.create(holder, holder, { expiryDate: '2026-06-10' });
    const old = await fixture.create(holder, holder, {
      documentTypeId: fixture.typeId('O-DCD'),
      expiryDate: '2026-06-10',
    });
    await fixture.submit(holder, old);
    // The renewal, whose own date is far away.
    const renewal = await fixture.create(holder, holder, {
      documentTypeId: fixture.typeId('O-DCD'),
      supersedesId: old,
      expiryDate: '2031-01-01',
    });
    await fixture.submit(holder, renewal);

    await run();

    for (const id of [draft, old, renewal]) expect(await warningsOf(id)).toEqual([]);
  });

  it('stops chasing the papers held for a company once it has left the project', async () => {
    const holder = await fixture.company({ partyType: 'main_contractor' });
    await appoint(holder, 'hr_officer');
    const sub = await fixture.company({
      partyType: 'domestic_subcontractor',
      accessMode: 'record_only',
    });
    const soon = { expiryDate: '2026-06-10' };
    const ofWorker = await fixture.createDocument(holder, await fixture.person(holder, sub), soon);
    await fixture.submitDocument(holder, ofWorker);
    const ofCompany = await fixture.create(holder, sub, soon);
    await fixture.submit(holder, ofCompany);

    await run();
    for (const id of [ofWorker, ofCompany]) expect(await warningsOf(id)).toHaveLength(1);

    await fixture.postgres.adminPool.query(
      `update participants set status = 'removed' where organisation_id = $1`,
      [sub],
    );
    await run(new Date('2026-06-12T08:00:00Z'));

    for (const id of [ofWorker, ofCompany]) expect(await warningsOf(id)).toHaveLength(1);
  });

  it('keeps the notices of a company to that company', async () => {
    const holder = await company();
    const other = await company();
    await passport(holder, '2026-06-10');
    await run();

    const count = (org: string) =>
      fixture.asCompany(org, async (tx) => {
        const rows = await tx
          .select()
          .from(expiryNotices)
          .where(sql`${expiryNotices.ownerOrgId} = ${holder}`);
        return rows.length;
      });

    expect(await count(holder)).toBe(1);
    expect(await count(other)).toBe(0);
  });

  it('warns the other companies when one of them fails', async () => {
    const failing = await company();
    const next = await company();
    const lost = await passport(failing, '2026-06-10');
    const kept = await passport(next, '2026-06-10');
    await fixture.postgres.adminPool.query(`
      create function refuse_one() returns trigger language plpgsql as $$
      begin
        if new.owner_org_id = '${failing}' then raise exception 'refused by the test'; end if;
        return new;
      end $$;
      create trigger refuse_one before insert on expiry_notice
        for each row execute function refuse_one()`);

    const summary = await run();
    await fixture.postgres.adminPool.query('drop function refuse_one cascade');

    expect(summary).toMatchObject({ failed: 1 });
    expect(await warningsOf(lost)).toEqual([]);
    expect(await warningsOf(kept)).toHaveLength(1);
  });

  it('goes on after the company a stopped run reached', async () => {
    const both = [await company(), await company()].sort();
    const [before, after] = both as [string, string];
    const done = await passport(before, '2026-06-10');
    const owed = await passport(after, '2026-06-10');

    await run(NOW, new AbortController().signal, before);

    expect(await warningsOf(done)).toEqual([]);
    expect(await warningsOf(owed)).toHaveLength(1);
  });

  it('asks for someone to be appointed, once a month, while nobody keeps the papers', async () => {
    const holder = await unkeptCompany();
    const id = await passport(holder, '2026-07-15');

    await run();
    await run();

    expect(await warningsOf(id)).toEqual([]);
    expect(await askedToAppoint(holder)).toHaveLength(1);

    await run(new Date('2026-07-01T08:00:00Z'));
    expect(await askedToAppoint(holder)).toHaveLength(2);
  });

  it('warns a person appointed later of the step that was waiting', async () => {
    const holder = await unkeptCompany();
    const id = await passport(holder, '2026-07-15');
    await run();

    await appoint(holder, 'timekeeper_hr');
    await run();

    expect(await warningsOf(id)).toHaveLength(1);
    expect(await askedToAppoint(holder)).toHaveLength(1);
  });

  it('asks nothing of a company with nothing due', async () => {
    const holder = await unkeptCompany();
    await passport(holder, '2027-09-01');

    await run();

    expect(await askedToAppoint(holder)).toEqual([]);
  });

  it('takes the warning days of the tenant for a type that has none of its own', async () => {
    await fixture.postgres.adminPool.query(
      `update document_type set default_alert_offsets_days = '{}' where code = 'P-PASSPORT'`,
    );
    await fixture.postgres.adminPool.query(
      `insert into compliance_settings (tenant_id, default_alert_offsets_days, expired_repeat_days)
       values ($1, '{5}', 7)
       on conflict (tenant_id) do update set default_alert_offsets_days = '{5}'`,
      [fixture.tenantId],
    );
    // Nine days ahead: owed under the app's own days, not under the tenant's five.
    const id = await passport(await company(), '2026-06-10');

    await run();

    expect(await warningsOf(id)).toEqual([]);
  });

  it('keeps its place when it is told to stop', async () => {
    const stopped = new AbortController();
    stopped.abort();

    const summary = await run(NOW, stopped.signal, '00000000-0000-0000-0000-000000000000');

    expect(summary).toMatchObject({ companies: 0, cursor: '00000000-0000-0000-0000-000000000000' });
  });
});
