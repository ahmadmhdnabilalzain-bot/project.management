/** The database's own rules for an opening and its quorum (design tender.md 4.5, 4.6). */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { type Bidders, bidders } from './support/tender-bidders.js';
import { PROJECT, TENANT } from './support/tender-world.js';

let world: Bidders;

beforeAll(async () => {
  world = await bidders();
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

interface Seat {
  readonly participantId: string;
  readonly orgId: string;
  readonly userId: string;
  readonly role: string;
}

/** The people on the tender, one for each party role it has. */
const listSeats = async () =>
  world.run<Seat & Record<string, unknown>>(
    `select distinct on (tp.role) tp.participant_id as "participantId", p.organisation_id as "orgId",
            m.user_id as "userId", tp.role
       from tender_party tp
       join participants p on p.tenant_id = tp.tenant_id and p.id = tp.participant_id
       join project_members m on m.tenant_id = tp.tenant_id and m.participant_id = tp.participant_id
      where tp.tender_id = $1
      order by tp.role, m.user_id`,
    [world.tenderId],
  );

/** The two companies every tender has: its employer and the one that runs it. */
const seats = async (): Promise<[Seat, Seat]> => {
  const [first, second] = await listSeats();
  if (!first || !second) throw new Error('the tender has fewer than two party roles');
  return [first, second];
};

/** One statement as the application, signed in as that seat. Resolves to the database's error code. */
const as = (seat: Seat, statement: ReturnType<typeof sql>) =>
  world.database
    .withScope(
      {
        tenantId: TENANT,
        projectId: PROJECT,
        participantId: seat.participantId,
        partyOrgId: seat.orgId,
      },
      async (tx) => (await tx.execute(statement)).rows,
    )
    .then(
      (rows) => ({ rows, code: 'ok' }),
      (error: unknown) => ({
        rows: [],
        code: (error as { cause?: { code?: string } }).cause?.code ?? String(error),
      }),
    );

const open = (seat: Seat, kind: string, quorum = 2) => {
  const id = randomUUID();
  return as(
    seat,
    sql`insert into tender_openings
          (id, tenant_id, project_id, tender_id, envelope_kind, quorum_required, requested_by)
        values (${id}, ${TENANT}, ${PROJECT}, ${world.tenderId}, ${kind}, ${quorum}, ${seat.userId})`,
  ).then((result) => ({ ...result, id }));
};

const confirm = (seat: Seat, openingId: string, role = seat.role, userId = seat.userId) =>
  as(
    seat,
    sql`insert into tender_opening_confirmations
          (tenant_id, project_id, tender_id, opening_id, user_id, participant_id, tender_party_role)
        values (${TENANT}, ${PROJECT}, ${world.tenderId}, ${openingId}, ${userId},
                ${seat.participantId}, ${role})`,
  );

const closeTender = async () => {
  const client = await world.fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update tenders set status = 'closed' where id = $1`, [world.tenderId]);
    await client.query('commit');
  } finally {
    client.release();
  }
};

describe('an opening', () => {
  it('is not started while the tender still takes bids', async () => {
    const [first] = await seats();

    expect((await open(first, 'single')).code).toBe('23514');
  });

  it('is started once for a closed tender, of the kind its envelopes call for', async () => {
    await closeTender();
    const [first] = await seats();

    expect((await open(first, 'technical')).code).toBe('23514');
    expect((await open(first, 'single', 1)).code).toBe('23514');
    expect((await open(first, 'single')).code).toBe('ok');
    expect((await open(first, 'single')).code).toBe('23505');
  });

  it('cannot be marked opened, or have its quorum lowered, by the application', async () => {
    const [first] = await seats();

    for (const change of [
      sql`status = 'opened', opened_at = now()`,
      sql`opened_at = now()`,
      sql`quorum_required = 2`,
    ]) {
      expect((await as(first, sql`update tender_openings set ${change}`)).code).toBe('42501');
    }
    expect((await as(first, sql`delete from tender_openings`)).code).toBe('42501');
  });
});

describe('a confirmation of an opening', () => {
  const openingId = async () => {
    const [opening] = await world.run<{ id: string }>(`select id from tender_openings`);
    if (!opening) throw new Error('no opening was started');
    return opening.id;
  };

  it('is given once by a person, by their own company, in a role it holds', async () => {
    const id = await openingId();
    const [first, second] = await seats();

    expect((await confirm(first, id, second.role)).code).toBe('23503');
    expect((await confirm(first, id)).code).toBe('ok');
    expect((await confirm(first, id)).code).toBe('23505');
    // Not in the name of another company, although that company holds the role.
    const forged = await as(
      first,
      sql`insert into tender_opening_confirmations
            (tenant_id, project_id, tender_id, opening_id, user_id, participant_id, tender_party_role)
          values (${TENANT}, ${PROJECT}, ${world.tenderId}, ${id}, ${second.userId},
                  ${second.participantId}, ${second.role})`,
    );
    expect(second.participantId).not.toBe(first.participantId);
    expect(forged.code).toBe('42501');
  });

  it('is never changed or taken back', async () => {
    const [first] = await seats();

    expect(
      (await as(first, sql`update tender_opening_confirmations set confirmed_at = now()`)).code,
    ).toBe('42501');
    expect((await as(first, sql`delete from tender_opening_confirmations`)).code).toBe('42501');
  });

  it('is not seen or given by a company that is not on the tender', async () => {
    const id = await openingId();
    const outsider = {
      participantId: randomUUID(),
      orgId: world.gulf.orgId,
      userId: randomUUID(),
      role: 'employer',
    };

    expect((await as(outsider, sql`select 1 from tender_openings`)).rows).toEqual([]);
    expect((await confirm(outsider, id)).code).not.toBe('ok');
  });
});
