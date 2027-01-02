/**
 * `pm_grants.hand_over_records` and `records_held_alone` (docs/design/party-hand-over.md): the host
 * gives the records a suspended company alone holds to the host or a main contractor.
 */
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { settlesWithin } from '../support/races.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { grantHelpers, grantSql, sqlState } from './grants-helpers.js';
import { SAMPLE_RECORD_TYPE, SAMPLE_TABLE } from './sample-grt-table.js';

let fixture: GrantsFixture;
const USER = { userId: IDS.user };

/** Puts the sample type of these tests on the list the database moves, or takes it off. */
const allowSample = (allowed: boolean) =>
  admin(`create or replace function pm_grants.hand_over_types() returns text[]
    language sql immutable set search_path = pg_catalog, pg_temp
    as $$ select array[${allowed ? `'${SAMPLE_RECORD_TYPE}'` : `'meeting'`}]::text[] $$`);

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 4 });
  await allowSample(true);
  // The developer hosts. The mark is set when a participation is created and never changes.
  await admin(`delete from participants where organisation_id = $1`, [IDS.client]);
  await admin(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode, is_host)
     values ($1, $2, $3, 'developer', 'active', 'user', true)`,
    [IDS.tenantA, IDS.projectA1, IDS.client],
  );
});

afterAll(async () => {
  await fixture.stop();
});

const admin = (text: string, values: unknown[] = []): Promise<pg.QueryResult> =>
  fixture.postgres.adminPool.query(text, values);

const setStatus = (org: string, status: string) =>
  admin(`update participants set status = $1 where project_id = $2 and organisation_id = $3`, [
    status,
    IDS.projectA1,
    org,
  ]);

const heldAlone = (caller: string, org: string) =>
  fixture.asParty(caller, (tx) => fixture.grants.heldAlone(tx, org));

const handOver = (caller: string, from: string, to: string) =>
  fixture.asParty(caller, (tx) =>
    fixture.grants.handOver(tx, USER, {
      participantId: IDS.user,
      fromOrgId: from,
      toOrgId: to,
      reason: 'Replaced on the project.',
    }),
  );

/** Writes rows that no trigger asks about: a state the application cannot make today. */
async function pastTheTriggers(work: (client: pg.PoolClient) => Promise<unknown>): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await work(client);
  } finally {
    await client.query(`set session_replication_role = default`);
    client.release();
  }
}

/** Each test starts with no grants and everybody active. */
async function fresh(): Promise<void> {
  await admin(`delete from record_party_grant`);
  await admin(
    `update participants set status = 'active' where project_id = $1 and status in ('suspended', 'removed')
       and organisation_id = any($2)`,
    [IDS.projectA1, [IDS.consultant, IDS.contractor, IDS.client]],
  );
}

async function noteOf(org: string, ...shared: [string, string][]): Promise<string> {
  const note = newId();
  await fixture.createNote(org, note);
  for (const [other, role] of shared) await grantHelpers(fixture).grantAs(org, note, other, role);
  return note;
}

describe('what a company holds alone', () => {
  it('counts records per type, leaving out those another originator can act on', async () => {
    await fresh();
    await noteOf(IDS.consultant);
    await noteOf(IDS.consultant, [IDS.contractor, 'reviewer']);
    await noteOf(IDS.consultant, [IDS.contractor, 'originator']);
    await noteOf(IDS.contractor, [IDS.consultant, 'copy']);

    await expect(heldAlone(IDS.client, IDS.consultant)).resolves.toEqual([
      { recordType: SAMPLE_RECORD_TYPE, records: 2 },
    ]);
  });

  it('answers the active host only', async () => {
    await fresh();
    await expect(heldAlone(IDS.contractor, IDS.consultant)).rejects.toMatchObject({
      reason: 'NOT_HOST',
    });
    await setStatus(IDS.client, 'suspended');
    await expect(heldAlone(IDS.client, IDS.consultant)).rejects.toMatchObject({
      reason: 'NOT_HOST',
    });
  });
});

describe('the guards of the database itself', () => {
  it('leaves a record that a suspended co-originator holds too', async () => {
    await fresh();
    const note = await noteOf(IDS.consultant, [IDS.contractor, 'originator']);
    await setStatus(IDS.contractor, 'suspended');
    await setStatus(IDS.consultant, 'suspended');

    await expect(handOver(IDS.client, IDS.consultant, IDS.client)).resolves.toEqual([]);

    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
  });

  it.each(['removed', 'record-only'])(
    'moves a record whose other originator is a %s company',
    async (kind) => {
      await fresh();
      const other = kind === 'removed' ? IDS.contractor : IDS.subcontractor;
      const note = await noteOf(IDS.consultant);
      // A removal revokes the grants of a company, and a record-only one is given none: a row of
      // either is one left from before those rules.
      if (kind === 'removed') await setStatus(other, 'removed');
      await pastTheTriggers((client) =>
        client.query(
          `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
             grant_role, granted_by_org_id)
           values ($1, $2, $3, $4, $5, 'originator', $6)`,
          [IDS.tenantA, IDS.projectA1, SAMPLE_RECORD_TYPE, note, other, IDS.consultant],
        ),
      );
      await setStatus(IDS.consultant, 'suspended');

      await expect(handOver(IDS.client, IDS.consultant, IDS.client)).resolves.toEqual([
        { recordType: SAMPLE_RECORD_TYPE, records: 1 },
      ]);

      await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual(
        [`${IDS.client}:originator`, `${other}:originator`].sort(),
      );
    },
  );

  // The service refuses these first, so the function is called as the application's role itself.
  it.each([
    ['a record-only company', IDS.subcontractor],
    ['a removed company', IDS.consultant],
  ])('refuses to take the records of %s, which is not suspended', async (_name, from) => {
    await fresh();
    if (from === IDS.consultant) await setStatus(from, 'removed');

    await expect(
      fixture.asParty(IDS.client, (tx) =>
        tx.execute(
          sql`select * from pm_grants.hand_over_records(${from}::uuid, ${IDS.contractor}::uuid)`,
        ),
      ),
    ).rejects.toMatchObject(sqlState('GR021'));
  });

  it('refuses a company that is still active under another appointment', async () => {
    await fresh();
    await noteOf(IDS.consultant);
    const second = newId();
    await admin(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
         access_mode)
       values ($1, $2, $3, $4, 'pmc', 'suspended', 'user')`,
      [second, IDS.tenantA, IDS.projectA1, IDS.consultant],
    );
    try {
      await expect(handOver(IDS.client, IDS.consultant, IDS.contractor)).rejects.toMatchObject({
        reason: 'HAND_OVER_NOT_ALLOWED',
      });
    } finally {
      await admin(`delete from participants where id = $1`, [second]);
    }
  });

  it('counts open approval steps for the host only', async () => {
    await fresh();
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(sql`select * from workflow_standing_of(${IDS.consultant}::uuid)`),
      ),
    ).rejects.toMatchObject(sqlState('GR019'));
  });
});

describe('handing over', () => {
  it('moves what was held alone, and the company reads nothing afterwards', async () => {
    await fresh();
    const alone = await noteOf(IDS.consultant);
    // The receiver already reads this one: its row becomes the originator one.
    const read = await noteOf(IDS.consultant, [IDS.contractor, 'addressee']);
    const elsewhere = await noteOf(IDS.contractor, [IDS.consultant, 'reviewer']);
    await setStatus(IDS.consultant, 'suspended');

    await expect(handOver(IDS.client, IDS.consultant, IDS.contractor)).resolves.toEqual([
      { recordType: SAMPLE_RECORD_TYPE, records: 2 },
    ]);

    await expect(grantHelpers(fixture).grantRows(alone)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await expect(grantHelpers(fixture).grantRows(read)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await expect(grantHelpers(fixture).grantRows(elsewhere)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.toEqual([]);
    await setStatus(IDS.consultant, 'removed');
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.toEqual([]);
    await expect(fixture.visibleNotes(IDS.contractor)).resolves.toContain(alone);
  });

  it('writes one audit event, filed under the appointment that is ending', async () => {
    await fresh();
    await noteOf(IDS.consultant);
    await setStatus(IDS.consultant, 'suspended');
    const events = async () =>
      (
        await admin(
          `select record_type, record_id, actor_id from audit_event
           where action = 'record_grant.hand_over' order by seq`,
        )
      ).rows as unknown[];
    const before = (await events()).length;

    await handOver(IDS.client, IDS.consultant, IDS.client);

    const after = await events();
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)).toEqual({
      record_type: 'participant',
      record_id: IDS.user,
      actor_id: IDS.user,
    });
  });

  it.each([
    ['a caller that is not the host', IDS.contractor, IDS.consultant, IDS.contractor, 'NOT_HOST'],
    [
      'the leaving company itself',
      IDS.client,
      IDS.consultant,
      IDS.consultant,
      'RECEIVER_NOT_ALLOWED',
    ],
    [
      'a company outside the project',
      IDS.client,
      IDS.consultant,
      IDS.outsider,
      'RECEIVER_NOT_ALLOWED',
    ],
    [
      'a record-only company',
      IDS.client,
      IDS.consultant,
      IDS.subcontractor,
      'RECEIVER_NOT_ALLOWED',
    ],
  ])('refuses %s', async (_name, caller, from, to, reason) => {
    await fresh();
    const note = await noteOf(IDS.consultant);
    await setStatus(IDS.consultant, 'suspended');
    await expect(handOver(caller, from, to)).rejects.toMatchObject({ reason });
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.consultant}:originator`,
    ]);
  });

  it('refuses a consultant as receiver, and a suspended main contractor', async () => {
    await fresh();
    await noteOf(IDS.contractor);
    await setStatus(IDS.contractor, 'suspended');
    await expect(handOver(IDS.client, IDS.contractor, IDS.consultant)).rejects.toMatchObject({
      reason: 'RECEIVER_NOT_ALLOWED',
    });
    await setStatus(IDS.contractor, 'active');
    await noteOf(IDS.consultant);
    await setStatus(IDS.consultant, 'suspended');
    await setStatus(IDS.contractor, 'suspended');
    await expect(handOver(IDS.client, IDS.consultant, IDS.contractor)).rejects.toMatchObject({
      reason: 'RECEIVER_NOT_ALLOWED',
    });
  });

  it.each([
    ['an active company', IDS.consultant],
    ['the host', IDS.client],
  ])('refuses to take the records of %s', async (_name, from) => {
    await fresh();
    await expect(handOver(IDS.client, from, IDS.contractor)).rejects.toMatchObject({
      reason: 'HAND_OVER_NOT_ALLOWED',
    });
  });
});

describe('a record type that is not on the list', () => {
  it('stops the whole hand-over, leaving every grant as it was', async () => {
    await fresh();
    const note = await noteOf(IDS.consultant);
    await setStatus(IDS.consultant, 'suspended');
    await allowSample(false);
    try {
      await expect(handOver(IDS.client, IDS.consultant, IDS.contractor)).rejects.toMatchObject({
        reason: 'TYPE_NOT_HANDED_OVER',
      });
      await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
        `${IDS.consultant}:originator`,
      ]);
    } finally {
      await allowSample(true);
    }
  });
});

describe('a hand-over and a grant at the same time', () => {
  it('waits for a record being made, and hands it over too', async () => {
    await fresh();
    const note = newId();
    // The consultant is mid-way through making a record: it holds the project lock shared.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let granted: () => void = () => undefined;
    const reached = new Promise<void>((resolve) => (granted = resolve));
    const making = fixture.asParty(IDS.consultant, async (tx) => {
      await tx.execute(sql`
        insert into ${sql.identifier(SAMPLE_TABLE)} (id, tenant_id, project_id, title)
        values (${note}, ${IDS.tenantA}, ${IDS.projectA1}, 'note')
      `);
      await tx.execute(grantSql(note, IDS.consultant, 'originator'));
      granted();
      await held;
    });
    await reached;
    // Suspended by another transaction while the first is open: the hand-over then has to wait.
    await setStatus(IDS.consultant, 'suspended');
    const moving = handOver(IDS.client, IDS.consultant, IDS.contractor);
    await expect(settlesWithin(moving, 500)).resolves.toBe('blocked');
    release();
    await making;

    await expect(moving).resolves.toEqual([{ recordType: SAMPLE_RECORD_TYPE, records: 1 }]);
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
  });

  it('makes a grant wait, and then refuses it to the company that left', async () => {
    await fresh();
    await noteOf(IDS.consultant);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let moved: () => void = () => undefined;
    const handedOver = new Promise<void>((resolve) => (moved = resolve));
    const moving = fixture.asParty(IDS.client, async (tx) => {
      // Not committed yet: to everybody else the consultant is still active, as in a real removal.
      await tx.execute(sql`
        update participants set status = 'suspended'
        where project_id = ${IDS.projectA1} and organisation_id = ${IDS.consultant}
      `);
      await fixture.grants.handOver(tx, USER, {
        participantId: IDS.user,
        fromOrgId: IDS.consultant,
        toOrgId: IDS.contractor,
        reason: 'Left.',
      });
      moved();
      await held;
    });
    await Promise.race([handedOver, moving]);
    const late = noteOf(IDS.consultant);
    await expect(settlesWithin(late, 500)).resolves.toBe('blocked');
    release();
    await moving;
    await expect(late).rejects.toMatchObject(sqlState('GR014'));
  });
});

describe('a payment claim that is handed over', () => {
  /** A claim of the consultant on a contract whose parties are the consultant and `parties`. */
  async function claimOn(...parties: string[]): Promise<string> {
    const [claim, contract] = [newId(), newId()];
    // Rows as the tracker leaves them, without the contract itself: the triggers that would ask
    // for it are off.
    await pastTheTriggers(async (client) => {
      await client.query(
        `insert into payment_claim (id, tenant_id, project_id, contract_id, owner_org_id, claim_no,
           period_from, period_to, created_by)
         values ($1, $2, $3, $4, $5, 1, '2026-11-01', '2026-11-30', $6)`,
        [claim, IDS.tenantA, IDS.projectA1, contract, IDS.consultant, IDS.user],
      );
      await client.query(
        `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
         select tenant_id, project_id, $1, id,
                case when organisation_id = $3 then 'contractor' else 'employer' end
           from participants where project_id = $2 and organisation_id = any($4)`,
        [contract, IDS.projectA1, IDS.consultant, [IDS.consultant, ...parties]],
      );
      await client.query(
        `insert into payment_claim_amount (claim_id, tenant_id, project_id, owner_org_id, currency,
           amount_minor, updated_by)
         values ($1, $2, $3, $4, 'AED', 765432100, $5)`,
        [claim, IDS.tenantA, IDS.projectA1, IDS.consultant, IDS.user],
      );
      await client.query(
        `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
           grant_role, granted_by_org_id)
         values ($1, $2, 'payment_claim', $3, $4, 'originator', $4)`,
        [IDS.tenantA, IDS.projectA1, claim, IDS.consultant],
      );
    });
    return claim;
  }

  const seenBy = (org: string, claim: string) =>
    fixture.asParty(org, async (tx) => ({
      claims: (await tx.execute(sql`select id from payment_claim where id = ${claim}`)).rows.length,
      amounts: (await tx.execute(sql`select 1 from payment_claim_amount where claim_id = ${claim}`))
        .rows.length,
    }));

  const staying = (to: string) =>
    fixture.asParty(IDS.client, (tx) => fixture.grants.claimsStaying(tx, IDS.consultant, to));

  beforeAll(async () => {
    await admin(`create or replace function pm_grants.hand_over_types() returns text[]
      language sql immutable set search_path = pg_catalog, pg_temp
      as $$ select array['payment_claim']::text[] $$`);
  });

  afterAll(() => allowSample(true));

  it('reaches a receiver that is a party of its contract, without its amount', async () => {
    await fresh();
    const claim = await claimOn(IDS.contractor);
    await setStatus(IDS.consultant, 'suspended');
    await expect(staying(IDS.contractor)).resolves.toBe(0);

    await expect(handOver(IDS.client, IDS.consultant, IDS.contractor)).resolves.toEqual([
      { recordType: 'payment_claim', records: 1 },
    ]);

    await expect(seenBy(IDS.contractor, claim)).resolves.toEqual({ claims: 1, amounts: 0 });
  });

  it('stays with the company that left when the receiver is not a party of its contract', async () => {
    await fresh();
    const claim = await claimOn();
    await setStatus(IDS.consultant, 'suspended');
    await expect(staying(IDS.contractor)).resolves.toBe(1);

    await expect(handOver(IDS.client, IDS.consultant, IDS.contractor)).resolves.toEqual([]);

    await expect(grantHelpers(fixture).grantRows(claim)).resolves.toEqual([]);
    await expect(seenBy(IDS.contractor, claim)).resolves.toEqual({ claims: 0, amounts: 0 });
    const owner = await admin(`select owner_org_id from payment_claim where id = $1`, [claim]);
    expect(owner.rows).toEqual([{ owner_org_id: IDS.consultant }]);
    // Nothing is held alone any more, so the appointment can end.
    await setStatus(IDS.consultant, 'removed');
  });

  it.each([
    ['removed', `status = 'removed'`],
    ['deleted', `deleted_at = now()`],
  ])(
    'stays when the receiver was a party of its contract in a %s record',
    async (_name, ending) => {
      await fresh();
      const claim = await claimOn(IDS.contractor);
      const { rows } = await admin(
        `update participants set ${ending} where project_id = $1 and organisation_id = $2
       returning id`,
        [IDS.projectA1, IDS.contractor],
      );
      const old = (rows as { id: string }[])[0]?.id;
      // The same company is back under a new appointment, which the contract does not name.
      const again = newId();
      await admin(
        `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
         access_mode)
       values ($1, $2, $3, $4, 'main_contractor', 'active', 'user')`,
        [again, IDS.tenantA, IDS.projectA1, IDS.contractor],
      );
      try {
        await setStatus(IDS.consultant, 'suspended');
        await expect(staying(IDS.contractor)).resolves.toBe(1);

        await expect(handOver(IDS.client, IDS.consultant, IDS.contractor)).resolves.toEqual([]);

        await expect(grantHelpers(fixture).grantRows(claim)).resolves.toEqual([]);
      } finally {
        await pastTheTriggers((client) =>
          client.query(`delete from contract_party where participant_id = $1`, [old]),
        );
        await admin(`delete from participants where id = $1`, [again]);
        await admin(`update participants set status = 'active', deleted_at = null where id = $1`, [
          old,
        ]);
      }
    },
  );

  it('tells the host only', async () => {
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        fixture.grants.claimsStaying(tx, IDS.consultant, IDS.contractor),
      ),
    ).rejects.toMatchObject({ reason: 'NOT_HOST' });
  });
});
