import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CRYPTO_ERROR_REASONS } from '../src/platform/crypto/crypto.errors.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import { CANARY_HOLDER } from '../src/platform/crypto/key-canary.js';
import { keyHolders } from '../src/platform/crypto/key-holders.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import type { Database } from '../src/platform/database/database.js';
import { insertHolder } from './support/key-holder-fixture.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { PersonKeyUpkeep } from '../src/platform/crypto/person-key-upkeep.js';

/**
 * L61-PEOPLE: a person's key is private to the organisation that holds their records, so that no
 * other party can count the installation's people. RULINGS §14: the main contractor holds the
 * people of a record-only employer.
 */

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MAIN_CONTRACTOR = 'c0000000-0000-4000-8000-000000000001';
const SUBCONTRACTOR = 'c0000000-0000-4000-8000-000000000002';
const CONSULTANT = 'c0000000-0000-4000-8000-000000000003';
const CLIENT = 'c0000000-0000-4000-8000-000000000004';
/** Has no login, so no request ever acts for it. */
const RECORD_ONLY = 'c0000000-0000-4000-8000-000000000005';
const OWN_WORKER = '11111111-1111-4111-8111-111111111111';
const RECORD_ONLY_WORKER = '22222222-2222-4222-8222-222222222222';
const SUBCONTRACTOR_WORKER = '33333333-3333-4333-8333-333333333333';

let postgres: MigratedPostgres;
let database: Database;
let keys: PersonKeyUpkeep;

const acting = <T>(
  organisation: string,
  work: Parameters<typeof database.withScope<T>>[1],
): Promise<T> => database.withScope({ tenantId: TENANT, partyOrgId: organisation }, work);

const visibleSubjects = (organisation: string): Promise<readonly string[]> =>
  acting(organisation, (tx) => keys.subjects(tx, null, 100));

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'A')`, [TENANT]);
  for (const id of [MAIN_CONTRACTOR, SUBCONTRACTOR, CONSULTANT, CLIENT, RECORD_ONLY]) {
    await insertHolder(postgres.adminPool, TENANT, id);
  }
  database = postgres.createAppDatabase(4);
  keys = new PersonKeyUpkeep(
    new DevelopmentKeyPort(new Uint8Array(32).fill(5)),
    new DrizzlePersonDataKeyStore(),
    { info: vi.fn(), debug: vi.fn() },
  );
  await acting(MAIN_CONTRACTOR, (tx) => keys.forSubject(tx, OWN_WORKER));
  // The main contractor records the people of the employer that has no login, as its own.
  await acting(MAIN_CONTRACTOR, (tx) => keys.forSubject(tx, RECORD_ONLY_WORKER));
  await acting(SUBCONTRACTOR, (tx) => keys.forSubject(tx, SUBCONTRACTOR_WORKER));
});

afterAll(async () => {
  await postgres.stop();
});

describe('who sees a person key', () => {
  it.each([
    [
      'the main contractor, its own and a record-only employer’s',
      MAIN_CONTRACTOR,
      [OWN_WORKER, RECORD_ONLY_WORKER],
    ],
    ['the subcontractor, its own', SUBCONTRACTOR, [SUBCONTRACTOR_WORKER]],
    ['the consultant, none', CONSULTANT, []],
    ['the client, none', CLIENT, []],
    ['the record-only employer, none', RECORD_ONLY, []],
  ])('shows %s', async (_who, organisation, subjects) => {
    await expect(visibleSubjects(organisation)).resolves.toEqual(subjects);
    const { rows } = await acting(organisation, (tx) =>
      tx.execute<{ count: string }>(sql`select count(*) from person_data_key`),
    );
    expect(Number(rows[0]?.count)).toBe(subjects.length);
  });

  it('shows none to a transaction that names no organisation', async () => {
    const { rows } = await database.withTenant(TENANT, (tx) =>
      tx.execute<{ count: string }>(sql`select count(*) from person_data_key`),
    );
    expect(Number(rows[0]?.count)).toBe(0);
  });

  it('does not let another party open, erase or take over a key', async () => {
    const key = await acting(MAIN_CONTRACTOR, (tx) => keys.forSubject(tx, OWN_WORKER));
    await expect(
      acting(CONSULTANT, (tx) => keys.byKeyId(tx, key.keyId, OWN_WORKER)),
    ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyNotFound });
    await acting(SUBCONTRACTOR, (tx) => keys.destroy(tx, OWN_WORKER));
    await expect(
      acting(MAIN_CONTRACTOR, (tx) => keys.byKeyId(tx, key.keyId, OWN_WORKER)),
    ).resolves.toEqual(key);
    await expect(
      acting(SUBCONTRACTOR, (tx) =>
        tx.execute(sql`update person_data_key set owner_org_id = ${CONSULTANT}`),
      ),
    ).rejects.toThrow();
  });

  it('refuses a holder that is no organisation, except the canary’s own key', async () => {
    const unknown = 'd0000000-0000-4000-8000-000000000009';
    const refused = acting(unknown, (tx) => keys.forSubject(tx, OWN_WORKER));
    await expect(refused).rejects.toMatchObject({
      cause: { constraint: 'person_data_key_holder_known' },
    });
    await expect(acting(CANARY_HOLDER, (tx) => keys.forSubject(tx, OWN_WORKER))).rejects.toThrow();
  });

  it('never lets a key change its holder, whoever asks', async () => {
    await expect(
      postgres.adminPool.query('update person_data_key set owner_org_id = $1', [CONSULTANT]),
    ).rejects.toMatchObject({ constraint: 'person_data_key_holder_immutable' });
  });

  it('lists the canary’s holder and every organisation for installation-wide jobs', async () => {
    await expect(keyHolders(database, TENANT).list()).resolves.toEqual([
      CANARY_HOLDER,
      MAIN_CONTRACTOR,
      SUBCONTRACTOR,
      CONSULTANT,
      CLIENT,
      RECORD_ONLY,
    ]);
  });
});
