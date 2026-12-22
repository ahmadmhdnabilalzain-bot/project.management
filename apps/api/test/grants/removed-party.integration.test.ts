/**
 * What happens to record grants when an organisation leaves a project: revoked with its last
 * appointment, refused while it is the only originator of a record.
 */
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { grantHelpers } from './grants-helpers.js';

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

  it('makes a grant to the leaving organisation wait, and then refuses it', async () => {
    const note = newId();
    await fixture.createNote(IDS.contractor, note);
    const result = await overlapping(
      (client) => removeAppointment(client, 'lead_consultant'),
      () => grantHelpers(fixture).grantAs(IDS.contractor, note, IDS.consultant, 'reviewer'),
    );
    expect(result).toMatchObject({ cause: { code: 'GR006' } });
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
