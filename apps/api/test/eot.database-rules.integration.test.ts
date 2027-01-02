/**
 * What PostgreSQL itself refuses on the extension of time tables, whatever the service does. Each
 * statement runs as the application role, in the scope of one party.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { PARTY, type PartyKey, PROJECT, scopeOf, TENANT } from './support/contract-fixtures.js';
import { type ContractWorld, ids, refusal, startContractWorld } from './support/contract-world.js';

const DENIED = '42501';
const CHECK = '23514';

let world: ContractWorld;

beforeAll(async () => {
  world = await startContractWorld();
}, 240_000);

afterAll(async () => {
  await world.postgres.stop();
});

/** The organisation of a seeded participant carries the same id. */
const as = <T>(who: PartyKey, work: (tx: TenantTransaction) => Promise<T>) =>
  world.database.withScope({ ...scopeOf(PARTY[who]), partyOrgId: PARTY[who] }, work);

const rows = async (who: PartyKey, statement: SQL) =>
  (await as(who, (tx) => tx.execute(statement))).rows;

const refused = async (who: PartyKey, statement: SQL) => (await refusal(rows(who, statement))).code;

const insertClaim = (id: string, author: PartyKey, extra: Record<string, SQL> = {}) => {
  const columns = Object.keys(extra).map((name) => sql`, ${sql.raw(name)}`);
  const values = Object.values(extra).map((value) => sql`, ${value}`);
  return sql`
    insert into eot_claims (id, tenant_id, project_id, contract_id, title_en, cause_party,
                            days_claimed, raised_by_org_id, raised_by_participant_id, created_by
                            ${sql.join(columns, sql``)})
    values (${id}, ${TENANT}, ${PROJECT}, ${ids.main}, 'Access', 'owner', 5, ${PARTY[author]},
            ${PARTY[author]}, ${randomUUID()}${sql.join(values, sql``)})`;
};

const set = (id: string, assignment: SQL) =>
  sql`update eot_claims set ${assignment} where id = ${id} returning id`;

async function draft(): Promise<string> {
  const id = randomUUID();
  await rows('mainContractor', insertClaim(id, 'mainContractor'));
  return id;
}

async function variationRow(status: 'draft' | 'withdrawn' | 'shared'): Promise<string> {
  const id = randomUUID();
  await rows(
    'mainContractor',
    sql`insert into variations (id, tenant_id, project_id, contract_id, title_en, lang, origin,
                                cause, raised_by_org_id, raised_by_participant_id, created_by)
        values (${id}, ${TENANT}, ${PROJECT}, ${ids.main}, 'Wall', 'en', 'contractor_request',
                'scope_change', ${PARTY.mainContractor}, ${PARTY.mainContractor},
                ${randomUUID()})`,
  );
  if (status === 'withdrawn') {
    await rows('mainContractor', sql`update variations set status = 'withdrawn' where id = ${id}`);
  }
  if (status === 'shared') {
    await rows(
      'mainContractor',
      sql`update variations set status = 'notified', shared_at = now() where id = ${id}`,
    );
  }
  return id;
}

const link = (claimId: string, variationId: string, author: PartyKey = 'mainContractor') => sql`
  insert into eot_claim_variation_links (tenant_id, project_id, contract_id, eot_claim_id,
                                         variation_id, relation, created_by)
  values (${TENANT}, ${PROJECT}, ${ids.main}, ${claimId}, ${variationId}, 'results_from',
          ${PARTY[author]})`;

const SERVE = sql`status = 'notice_served', notice_served_on = '2026-12-20',
                  notice_served_to = 'both',
                  notice_clause_ref = '20.2.1', shared_at = now()`;
const submission = (ref: string) => sql`
  status = 'submitted', ref = ${ref}, shared_at = coalesce(shared_at, now()),
  submitted_at = now(), owner_acceptance_required = true`;

async function submitted(): Promise<string> {
  const id = await draft();
  await rows('mainContractor', link(id, await variationRow('shared')));
  await rows('mainContractor', set(id, submission(`EOT-${id}`)));
  return id;
}

describe('a claim row', () => {
  it('starts as a draft with nothing decided', async () => {
    const extras: Record<string, SQL>[] = [
      { status: sql`'withdrawn'` },
      { ref: sql`'EOT-1'` },
      { shared_at: sql`now()` },
      { submitted_at: sql`now()` },
      { decided_at: sql`now()` },
      { owner_acceptance_required: sql`false` },
      { days_determined: sql`3` },
      { days_accepted: sql`3` },
      { notice_served_on: sql`'2026-12-20'`, notice_served_to: sql`'both'` },
    ];
    for (const extra of extras) {
      const statement = insertClaim(randomUUID(), 'mainContractor', extra);
      expect(await refused('mainContractor', statement), Object.keys(extra).join()).toBe(CHECK);
    }
  });

  it('is written by the contractor of the contract, in its own name', async () => {
    expect(await refused('developer', insertClaim(randomUUID(), 'developer'))).toBe(DENIED);
    expect(await refused('developer', insertClaim(randomUUID(), 'mainContractor'))).toBe(DENIED);
    const id = await draft();
    await rows('mainContractor', set(id, SERVE));
    for (const who of ['developer', 'supervision'] as const) {
      expect(await rows(who, sql`select id from eot_claims where id = ${id}`), who).toHaveLength(1);
      expect(await rows(who, set(id, sql`days_claimed = 1`)), who).toEqual([]);
    }
  });

  it('gives the contractor no determination, acceptance or decision date, and no delete', async () => {
    const id = await draft();
    for (const assignment of [
      sql`days_determined = 1`,
      sql`days_accepted = 1`,
      sql`decided_at = now()`,
    ]) {
      expect(await refused('mainContractor', set(id, assignment))).toBe(CHECK);
    }
    expect(await refused('mainContractor', sql`delete from eot_claims where id = ${id}`)).toBe(
      DENIED,
    );
  });

  it('takes only its contractor’s steps before the chain', async () => {
    const id = await draft();
    for (const assignment of [
      sql`status = 'accepted', shared_at = now()`,
      sql`shared_at = now()`,
      sql`ref = 'EOT-X'`,
      sql`submitted_at = now()`,
      sql`owner_acceptance_required = false`,
      sql`status = 'notice_served', shared_at = now()`,
      sql`notice_served_on = '2026-12-20', notice_served_to = 'both'`,
      // A notice with no clause.
      sql`status = 'notice_served', notice_served_on = '2026-12-20', notice_served_to = 'both',
          shared_at = now()`,
    ]) {
      expect(await refused('mainContractor', set(id, assignment))).toBe(CHECK);
    }
  });

  it('is not moved past a served notice by anyone', async () => {
    const id = await draft();
    await rows('mainContractor', set(id, SERVE));
    for (const status of ['under_assessment', 'accepted', 'rejected'] as const) {
      expect(await refused('mainContractor', set(id, sql`status = ${status}`)), status).toBe(CHECK);
    }
  });

  it('keeps a served notice, and the moment it was shown', async () => {
    const id = await draft();
    await rows('mainContractor', set(id, SERVE));
    for (const assignment of [
      sql`notice_served_on = null`,
      sql`status = 'draft', notice_served_on = null`,
      sql`status = 'withdrawn', notice_served_on = null`,
      sql`shared_at = null`,
      sql`shared_at = now() + interval '1 day'`,
    ]) {
      expect(await refused('mainContractor', set(id, assignment))).toBe(CHECK);
    }
  });

  it('takes no notice dated after today in the UAE', async () => {
    const id = await draft();
    const today = sql`(now() at time zone 'Asia/Dubai')::date`;
    await rows('mainContractor', set(id, SERVE));

    const ahead = set(id, sql`notice_served_on = ${today} + 1`);
    expect(await refused('mainContractor', ahead)).toBe(CHECK);
    expect(await rows('mainContractor', set(id, sql`notice_served_on = ${today}`))).toHaveLength(1);
  });

  it('is submitted only numbered, dated, with its days, the owner step and a basis', async () => {
    const based = await draft();
    await rows('mainContractor', link(based, await variationRow('shared')));
    const good = {
      status: sql`'submitted'`,
      ref: sql`${`EOT-${based}`}`,
      shared_at: sql`now()`,
      submitted_at: sql`now()`,
      owner_acceptance_required: sql`true`,
    };
    for (const [without, value] of [
      ['ref', sql`null`],
      ['submitted_at', sql`null`],
      ['owner_acceptance_required', sql`false`],
      ['days_claimed', sql`null`],
    ] as const) {
      const assignments = Object.entries({ ...good, [without]: value }).map(
        ([name, to]) => sql`${sql.raw(name)} = ${to}`,
      );
      expect(
        await refused('mainContractor', set(based, sql.join(assignments, sql`, `))),
        without,
      ).toBe(CHECK);
    }
    for (const status of ['draft', 'withdrawn'] as const) {
      const id = await draft();
      await rows('mainContractor', link(id, await variationRow(status)));
      expect(await refused('mainContractor', set(id, submission(`EOT-${id}`))), status).toBe(CHECK);
    }
  });

  it('is not claimed differently once submitted, or changed once withdrawn', async () => {
    const sent = await submitted();
    const gone = await draft();
    await rows('mainContractor', set(gone, sql`status = 'withdrawn'`));
    for (const id of [sent, gone]) {
      expect(await refused('mainContractor', set(id, sql`days_claimed = 9`))).toBe(CHECK);
    }
  });
});

/** A submitted claim whose consultant step opened, as the submitter's request leaves it. */
async function assessing(): Promise<string> {
  const id = await submitted();
  await rows('mainContractor', set(id, sql`status = 'under_assessment'`));
  return id;
}

describe('a claim in review', () => {
  it('is moved by the side of the contract whose turn it is', async () => {
    const id = await assessing();
    const determine = set(id, sql`days_determined = 3`);
    expect(await refused('mainContractor', determine)).toBe(CHECK);
    expect(await refused('developer', determine)).toBe(CHECK);
    for (const status of ['awaiting_owner', 'accepted', 'returned'] as const) {
      expect(await refused('mainContractor', set(id, sql`status = ${status}`)), status).toBe(CHECK);
    }
    expect(await refused('supervision', set(id, sql`status = 'awaiting_owner'`))).toBe(CHECK);
    await rows('supervision', determine);
    await rows('supervision', set(id, sql`status = 'awaiting_owner'`));

    for (const assignment of [
      sql`days_determined = 4`,
      sql`status = 'accepted', days_accepted = 3, decided_at = now()`,
    ]) {
      expect(await refused('supervision', set(id, assignment))).toBe(CHECK);
    }
    for (const assignment of [
      sql`status = 'accepted', days_accepted = 4, decided_at = now()`,
      sql`status = 'accepted', days_accepted = 3`,
      sql`days_accepted = 3`,
      sql`days_determined = 4`,
      sql`status = 'returned'`,
    ]) {
      expect(await refused('developer', set(id, assignment))).toBe(CHECK);
    }
    await rows(
      'developer',
      set(id, sql`status = 'accepted', days_accepted = 3, decided_at = now()`),
    );
    expect(await rows('mainContractor', set(id, sql`has_cost = true`)).catch(() => 'refused')).toBe(
      'refused',
    );
  });

  it('leaves the reviewer the contractor’s words and number as they are', async () => {
    const id = await assessing();
    for (const assignment of [
      sql`days_claimed = 1`,
      sql`title_en = 'Other'`,
      sql`has_cost = true`,
      sql`ref = 'EOT-OTHER'`,
      sql`submitted_at = now()`,
      sql`decided_at = now()`,
    ]) {
      expect(await refused('supervision', set(id, assignment))).toBe(CHECK);
    }
  });
});

describe('a basis link', () => {
  it('is added by the raising company while the claim is open, and never changed', async () => {
    const id = await draft();
    await rows('mainContractor', set(id, SERVE));
    const basis = await variationRow('shared');
    expect(await refused('developer', link(id, basis, 'developer'))).toBe(DENIED);
    const sent = await submitted();
    expect(await refused('mainContractor', link(sent, basis))).toBe(DENIED);
    await rows('mainContractor', link(id, basis));
    for (const statement of [
      sql`delete from eot_claim_variation_links where eot_claim_id = ${id}`,
      sql`update eot_claim_variation_links set relation = 'supports' where eot_claim_id = ${id}`,
    ]) {
      expect(await refused('mainContractor', statement)).toBe(DENIED);
    }
  });

  it('is shown only with both of its ends', async () => {
    const hiddenClaim = await draft();
    const shared = await variationRow('shared');
    await rows('mainContractor', link(hiddenClaim, shared));
    const claim = await draft();
    await rows('mainContractor', set(claim, SERVE));
    const hidden = await variationRow('draft');
    await rows('mainContractor', link(claim, hidden));
    for (const id of [hiddenClaim, claim]) {
      const statement = sql`select 1 from eot_claim_variation_links where eot_claim_id = ${id}`;
      expect(await rows('mainContractor', statement)).toHaveLength(1);
      expect(await rows('developer', statement)).toEqual([]);
    }
  });
});
