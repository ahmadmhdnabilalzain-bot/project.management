/**
 * Which record types a hand-over may move (docs/design/party-hand-over.md). A new type that uses
 * grants must be classified here before it ships: one the client side or a consultant must not see,
 * payment claims and subcontractor money above all, needs its own guard before it goes on the list.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';

/** Types a hand-over must never move as it is, each with why. */
const NEVER_MOVED: Readonly<Record<string, string>> = {};

let postgres: MigratedPostgres;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

/** The record types of the schema: each GRT table declares one through its originator trigger. */
async function declaredTypes(): Promise<string[]> {
  const { rows } = await postgres.adminPool.query<{ type: string }>(
    `select split_part(encode(t.tgargs, 'escape'), E'\\\\000', 1) as type
       from pg_trigger t
      where t.tgname = 'grt_originator_required' and not t.tgisinternal order by 1`,
  );
  return rows.map((row) => row.type);
}

describe('the record types a hand-over moves', () => {
  it('lists or excludes every type that uses grants, and nothing else', async () => {
    const { rows } = await postgres.adminPool.query<{ types: string[] }>(
      `select pm_grants.hand_over_types() as types`,
    );
    const moved = rows[0]?.types ?? [];
    const declared = await declaredTypes();

    expect(declared.length).toBeGreaterThan(0);
    expect([...moved, ...Object.keys(NEVER_MOVED)].sort()).toEqual(declared);
  });
});
