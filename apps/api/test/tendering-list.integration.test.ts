import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { TenderRepository } from '../src/modules/tendering/tendering.repository.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import { type Member, PROJECT, provisionTenderWorld, TENANT } from './support/tender-world.js';
import type { TenderWorld } from './support/tender-world.js';

/**
 * A list starts from the caller's own memberships. Row security asks `is_tender_member` for every
 * tender row it reads, so the number of those calls is the number of rows read: it must not grow
 * with the tenders of other companies, whose number the time of an answer would otherwise tell.
 */
const HIDDEN = 2000;

let world: TenderWorld;
let runner: Member;
let other: Member;
/** Connections that signed in after function calls were counted. */
let counted: Database;

const insertMany = (member: Member, count: number) =>
  world.database.withScope(
    { tenantId: TENANT, projectId: PROJECT, participantId: member.participantId },
    (tx) =>
      tx.execute(sql`
        insert into tenders (tenant_id, project_id, kind, parent_contract_id, title_en)
        select ${TENANT}, ${PROJECT}, 'subcontract', ${member.contractId}, 'Bulk ' || n
          from generate_series(1, ${sql.raw(String(count))}) n`),
  );

beforeAll(async () => {
  world = await provisionTenderWorld();
  ({ runner, otherContractor: other } = world.members);
  await insertMany(runner, HIDDEN);
  // One statement, so all three carry one instant and the id alone orders them.
  await insertMany(other, 3);
  await world.run(`analyze tenders, tender_party, participants`);
  await world.run(`alter role pm_app set track_functions = 'all'`);
  counted = world.fixture.createAppDatabase(1);
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const page = (limit: number, after?: { createdAt: Date; id: string }) =>
  counted.withScope(
    { tenantId: TENANT, projectId: PROJECT, participantId: other.participantId },
    async (tx) => {
      const rows = await new TenderRepository().list(
        tx,
        { projectId: PROJECT, participantId: other.participantId },
        { limit, after },
      );
      const stats = await tx.execute(
        sql`select calls from pg_stat_xact_user_functions where funcname = 'is_tender_member'`,
      );
      return { rows, reads: Number(stats.rows[0]?.['calls'] ?? 0) };
    },
  );

describe('the list of a company among many tenders of another', () => {
  it.each([1, 50])('reads its own rows only, with a page of %i', async (limit) => {
    const { rows, reads } = await page(limit);

    expect(rows).toHaveLength(Math.min(limit + 1, 3));
    // A few calls for each of the three own tenders (two roles, one header, once or twice over),
    // and nothing that grows with the hidden ones: without the fix this is above 2000.
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThan(30);
  });

  it('keeps the order and the cursor among tenders of one instant', async () => {
    const seen: string[] = [];
    let after: { createdAt: Date; id: string } | undefined;
    for (let turn = 0; turn < 3; turn += 1) {
      const [first] = (await page(1, after)).rows;
      if (first === undefined) break;
      seen.push(first.id);
      after = first;
    }

    expect(seen).toHaveLength(3);
    expect(seen).toEqual([...seen].sort());
    expect((await page(1, after)).rows).toEqual([]);
  });
});
