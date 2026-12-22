/**
 * What happens to record grants when an organisation leaves a project: revoked with its last
 * appointment, refused while it is the only originator of a record.
 */
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { grantHelpers, grantSql, sqlState } from './grants-helpers.js';
import { SAMPLE_RECORD_TYPE } from './sample-grt-table.js';

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

/** Changes the consultant's appointments on A1 as the superuser, the way an administrator would. */
const change = (set: string, partyType = 'lead_consultant'): Promise<unknown> =>
  fixture.postgres.adminPool.query(
    `update participants set ${set} where project_id = $1 and organisation_id = $2 and party_type = $3`,
    [IDS.projectA1, IDS.consultant, partyType],
  );

/** Gives the consultant a second appointment on project A1, or brings the one it has back. */
async function secondAppointment(): Promise<void> {
  const revived = await change("status = 'active'", 'supervision_consultant');
  if ((revived as pg.QueryResult).rowCount === 0) {
    await fixture.postgres.adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, 'supervision_consultant', 'active')`,
      [IDS.tenantA, IDS.projectA1, IDS.consultant],
    );
  }
}

async function sharedNote(): Promise<string> {
  const note = newId();
  await fixture.createNote(IDS.contractor, note);
  await grantHelpers(fixture).grantAs(IDS.contractor, note, IDS.consultant, 'reviewer');
  return note;
}

/** Drops the grants of records a test is done with: a sole originator would block later removals. */
const forget = (notes: readonly string[]) =>
  fixture.postgres.adminPool.query(`delete from record_party_grant where record_id = any($1)`, [
    notes,
  ]);

/** An extra appointment on A1, for one test. */
async function appointed(org: string, partyType: string, status: string, login = 'user') {
  const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [IDS.tenantA, IDS.projectA1, org, partyType, status, login],
  );
  return () =>
    fixture.postgres.adminPool.query(`delete from participants where id = $1`, [rows[0]?.id]);
}

describe('which remaining appointment keeps the grants', () => {
  it.each([
    ['an invited', 'supervision_consultant', 'invited', 'user', false],
    ['a record-only', 'domestic_subcontractor', 'active', 'record_only', false],
    ['a suspended', 'supervision_consultant', 'suspended', 'user', true],
  ])('%s one: %s', async (_name, partyType, status, login, keeps) => {
    await fixture.postgres.adminPool.query(
      `delete from participants where organisation_id = $1 and party_type = 'supervision_consultant'`,
      [IDS.consultant],
    );
    const note = await sharedNote();
    const drop = await appointed(IDS.consultant, partyType, status, login);
    try {
      await change("status = 'removed'");
      await expect(grantHelpers(fixture).grantRows(note)).resolves.toHaveLength(keeps ? 2 : 1);
    } finally {
      await drop();
      await change("status = 'active'");
    }
  });

  it('takes nothing from an invited party when its appointment is only edited', async () => {
    const note = await sharedNote();
    await change("status = 'invited'");
    await change('updated_at = now()');
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toHaveLength(2);
    await change("status = 'active'");
  });

  it.each([
    ['a holder that is not an originator', 'reviewer'],
    ['an originator that only holds an invitation', 'originator'],
  ])('refuses the removal of the sole originator beside %s', async (_name, role) => {
    const note = newId();
    await fixture.createNote(IDS.consultant, note);
    await grantHelpers(fixture).grantAs(IDS.consultant, note, IDS.client, role);
    const setClient = (status: string) =>
      fixture.postgres.adminPool.query(
        `update participants set status = $1 where project_id = $2 and organisation_id = $3`,
        [status, IDS.projectA1, IDS.client],
      );
    if (role === 'originator') {
      await setClient('invited');
    }
    try {
      await expect(change("status = 'removed'")).rejects.toMatchObject({ code: 'GR015' });
    } finally {
      await setClient('active');
      await forget([note]);
    }
  });

  // The same rule for a revoke: the last originator that can act stays.
  it.each([
    ['invited', false],
    ['suspended', true],
  ])('lets an originator revoke itself beside one that is %s: %s', async (status, allowed) => {
    const note = newId();
    await fixture.createNote(IDS.contractor, note);
    await grantHelpers(fixture).grantAs(IDS.contractor, note, IDS.consultant, 'originator');
    await change(`status = '${status}'`);
    try {
      const own = grantHelpers(fixture).revokeAs(IDS.contractor, note, IDS.contractor);
      if (allowed) {
        await expect(own).resolves.toBe(true);
      } else {
        await expect(own).rejects.toMatchObject(sqlState('GR008'));
        // The one that cannot act may still be revoked, while an effective one stays.
        await expect(
          grantHelpers(fixture).revokeAs(IDS.contractor, note, IDS.consultant),
        ).resolves.toBe(true);
      }
    } finally {
      await forget([note]);
      await change("status = 'active'");
    }
  });

  it('leaves the grants of the organisation on its other projects', async () => {
    const note = newId();
    const onA2 = { projectId: IDS.projectA2 };
    await fixture.createNote(IDS.contractor, note, onA2);
    await fixture.asParty(
      IDS.contractor,
      (tx) => tx.execute(grantSql(note, IDS.consultant, 'reviewer')),
      onA2,
    );
    await change("status = 'removed'");
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toHaveLength(2);
    await change("status = 'active'");
  });
});

describe('an organisation that leaves a project', () => {
  it.each([
    ["status = 'removed'", "status = 'active'"],
    ['deleted_at = now()', 'deleted_at = null'],
  ])('loses its grants on %s and does not get them back', async (leave, back) => {
    const note = await sharedNote();
    await change(leave);
    await change(back);
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.not.toContain(note);
  });

  it('keeps them while suspended', async () => {
    const note = await sharedNote();
    await change("status = 'suspended'");
    await change("status = 'active'");
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.toContain(note);
  });

  it('keeps them while another appointment of the organisation takes part', async () => {
    const note = await sharedNote();
    await secondAppointment();
    await change("status = 'removed'");
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.toContain(note);
    await change("status = 'removed'", 'supervision_consultant');
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await change("status = 'active'");
  });

  const appointment = async (): Promise<string> => {
    const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
      `select id from participants
       where project_id = $1 and organisation_id = $2 and party_type = 'lead_consultant'`,
      [IDS.projectA1, IDS.consultant],
    );
    return rows[0]?.id ?? '';
  };

  it.each([
    [
      'moved to another project',
      `project_id = '${IDS.projectA2}', party_type = 'supervision_consultant'`,
    ],
    ['given to another organisation', `organisation_id = '${IDS.outsider}'`],
  ])('loses them when its only appointment is %s', async (_name, move) => {
    const note = await sharedNote();
    const id = await appointment();
    await fixture.postgres.adminPool.query(`update participants set ${move} where id = $1`, [id]);
    try {
      await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
        `${IDS.contractor}:originator`,
      ]);
    } finally {
      await fixture.postgres.adminPool.query(
        `update participants set project_id = $1, organisation_id = $2, party_type = 'lead_consultant' where id = $3`,
        [IDS.projectA1, IDS.consultant, id],
      );
    }
  });

  it('loses them when the appointment row is deleted', async () => {
    const note = await sharedNote();
    await fixture.postgres.adminPool.query(`delete from participants where id = $1`, [
      await appointment(),
    ]);
    try {
      await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
        `${IDS.contractor}:originator`,
      ]);
    } finally {
      await fixture.postgres.adminPool.query(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
         values ($1, $2, $3, 'lead_consultant', 'active')`,
        [IDS.tenantA, IDS.projectA1, IDS.consultant],
      );
    }
  });

  it('leaves the tenant and project of the changing transaction as they were', async () => {
    const client = await fixture.postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
        [IDS.tenantB, IDS.projectB1],
      );
      await removeAppointment(client, 'lead_consultant');
      const { rows } = await client.query(
        `select current_setting('app.tenant_id') as tenant, current_setting('app.project_id') as project`,
      );
      expect(rows).toEqual([{ tenant: IDS.tenantB, project: IDS.projectB1 }]);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  // A record with no grant at all would be taken as new, and anyone could claim it.
  it('is refused while it is the only originator of a record, and keeps everything', async () => {
    const note = newId();
    await fixture.createNote(IDS.consultant, note);
    await expect(change("status = 'removed'")).rejects.toMatchObject({ code: 'GR015' });
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.toContain(note);
    // With a second originator the removal goes through, and the record keeps a controller.
    await grantHelpers(fixture).grantAs(IDS.consultant, note, IDS.contractor, 'originator');
    await change("status = 'removed'");
    await change("status = 'active'");
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
  });

  it('is revoked by the runtime role too, which has no project in scope', async () => {
    const note = newId();
    await fixture.createNote(IDS.contractor, note);
    await grantHelpers(fixture).grantAs(IDS.contractor, note, IDS.client, 'copy');
    await fixture.database.withTenant(IDS.tenantA, (tx) =>
      tx.execute(
        sql`update participants set status = 'removed'
            where project_id = ${IDS.projectA1} and organisation_id = ${IDS.client}`,
      ),
    );
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
  });
});

/** Runs `second` while `first` holds its transaction open, and lets `first` commit once it waits. */
async function overlapping(
  first: (client: pg.PoolClient) => Promise<unknown>,
  second: () => Promise<unknown>,
): Promise<unknown> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    await first(client);
    const outcome = second().catch((error: unknown) => error);
    // Asked on the first connection: the pool has none to spare, and pg_locks is never cached.
    await vi.waitFor(async () => {
      const waiting = await client.query(
        `select 1 from pg_locks where locktype = 'advisory' and not granted`,
      );
      expect(waiting.rowCount).toBe(1);
    });
    await client.query('commit');
    return await outcome;
  } finally {
    await client.query('rollback');
    client.release();
  }
}

const removeAppointment = (client: pg.PoolClient, partyType: string): Promise<unknown> =>
  client.query(
    `update participants set status = 'removed'
     where project_id = $1 and organisation_id = $2 and party_type = $3`,
    [IDS.projectA1, IDS.consultant, partyType],
  );

describe('removal and a concurrent change', () => {
  // The record-only party holds no grant: the refusal does not depend on what there is to revoke.
  it.each(['repeatable read', 'serializable'])(
    'is refused under %s isolation, which would miss a grant committed meanwhile',
    async (level) => {
      const note = await sharedNote();
      const client = await fixture.postgres.adminPool.connect();
      const run = (set: string): Promise<unknown> =>
        client.query(
          `update participants set ${set} where project_id = $1 and organisation_id = $2`,
          [IDS.projectA1, IDS.consultant],
        );
      try {
        await client.query(`begin isolation level ${level}`);
        await run("status = 'suspended'");
        await expect(run("status = 'removed'")).rejects.toMatchObject({ code: 'GR013' });
      } finally {
        await client.query('rollback');
        client.release();
      }
      await expect(fixture.visibleNotes(IDS.consultant)).resolves.toContain(note);
    },
  );

  /** A transaction of its own, acting as `org`; a lock it cannot get fails after two seconds. */
  const transaction = async (org: string) => {
    const client = await fixture.postgres.adminPool.connect();
    await client.query('begin');
    await client.query(`set local lock_timeout = '2s'`);
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true), set_config('app.party_org_id', $3, true)`,
      [IDS.tenantA, IDS.projectA1, org],
    );
    return client;
  };
  const grantOn = (client: pg.PoolClient, record: string, org: string) =>
    client.query(`select pm_grants.grant_record_access($1, $2, $3, 'copy')`, [
      SAMPLE_RECORD_TYPE,
      record,
      org,
    ]);

  // Contractor to Y, consultant to X, contractor to X, consultant to Y: a lock per
  // organisation made the third wait and the fourth a deadlock.
  it('lets grants on different records run side by side', async () => {
    const drops = [
      await appointed(IDS.outsider, 'supervision_consultant', 'active'),
      await appointed(IDS.removed, 'supervision_consultant', 'active'),
    ];
    const notes = [newId(), newId(), newId(), newId()] as const;
    for (const [index, note] of notes.entries()) {
      await fixture.createNote(index % 2 === 0 ? IDS.contractor : IDS.consultant, note);
    }
    try {
      const first = await transaction(IDS.contractor);
      const second = await transaction(IDS.consultant);
      try {
        await grantOn(first, notes[0], IDS.removed);
        await grantOn(second, notes[1], IDS.outsider);
        await grantOn(first, notes[2], IDS.outsider);
        await grantOn(second, notes[3], IDS.removed);
        await first.query('commit');
        await second.query('commit');
      } finally {
        for (const client of [first, second]) {
          await client.query('rollback');
          client.release();
        }
      }
      // Read before the appointments are dropped, which revokes what they were granted.
      for (const note of notes) {
        await expect(grantHelpers(fixture).grantRows(note)).resolves.toHaveLength(2);
      }
    } finally {
      await forget(notes);
      await Promise.all(drops.map((drop) => drop()));
    }
  });

  it('removes a grant made while the removal was waiting for it', async () => {
    const note = newId();
    await fixture.createNote(IDS.contractor, note);
    await overlapping(
      async (client) => {
        await client.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true), set_config('app.party_org_id', $3, true)`,
          [IDS.tenantA, IDS.projectA1, IDS.contractor],
        );
        await grantOn(client, note, IDS.consultant);
      },
      () => change("status = 'removed'"),
    );
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await change("status = 'active'");
  });

  it('removes a party with 25,000 grants', async () => {
    await fixture.postgres.adminPool.query(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       select $1, $2, $5, gen_random_uuid(), $3, 'reviewer', $4 from generate_series(1, 25000)`,
      [IDS.tenantA, IDS.projectA1, IDS.consultant, IDS.contractor, SAMPLE_RECORD_TYPE],
    );
    await change("status = 'removed'");
    const { rows } = await fixture.postgres.adminPool.query(
      `select count(*)::int as held from record_party_grant where project_id = $1 and org_id = $2`,
      [IDS.projectA1, IDS.consultant],
    );
    expect(rows).toEqual([{ held: 0 }]);
    await change("status = 'active'");
  });

  it('makes a grant to the leaving organisation wait, and then refuses it', async () => {
    const note = newId();
    await fixture.createNote(IDS.contractor, note);
    const result = await overlapping(
      (client) => removeAppointment(client, 'lead_consultant'),
      () => grantHelpers(fixture).grantAs(IDS.contractor, note, IDS.consultant, 'reviewer'),
    );
    expect(result).toMatchObject({ cause: { code: 'GR006' } });
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await change("status = 'active'");
  });

  it('revokes when the last two appointments end at the same time', async () => {
    await secondAppointment();
    const note = await sharedNote();
    await overlapping(
      (client) => removeAppointment(client, 'lead_consultant'),
      () => change("status = 'removed'", 'supervision_consultant'),
    );
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await change("status = 'active'");
  });
});
