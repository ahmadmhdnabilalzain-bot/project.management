import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { CRYPTO_ERROR_REASONS } from '../src/platform/crypto/crypto.errors.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import type { Database } from '../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { failureMessage } from './support/tenancy-database.js';

import { HOLDER_A, HOLDER_B, insertHolder } from './support/key-holder-fixture.js';
import { PersonKeyUpkeep } from '../src/platform/crypto/person-key-upkeep.js';
const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SCOPE_A = { tenantId: TENANT_A, partyOrgId: HOLDER_A };
const SCOPE_B = { tenantId: TENANT_B, partyOrgId: HOLDER_B };
const PERSON_1 = '11111111-1111-4111-8111-111111111111';
const PERSON_2 = '22222222-2222-4222-8222-222222222222';
const SECRET = 'PASSPORT-CANARY-7731905';
const BINDING = {
  table: 'person_document',
  column: 'number_enc',
  rowId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
} as const;

let postgres: MigratedPostgres;
let database: Database;
let keys: PersonKeyUpkeep;
let encryption: ColumnEncryption;

const quiet = { info: vi.fn(), debug: vi.fn(), error: vi.fn() };

const rowCount = async (where = 'true'): Promise<number> => {
  const { rows } = await postgres.adminPool.query<{ count: string }>(
    `select count(*) from person_data_key where ${where}`,
  );
  return Number(rows[0]?.count);
};

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'A'), ($2, 'B')`, [
    TENANT_A,
    TENANT_B,
  ]);
  await insertHolder(postgres.adminPool, TENANT_A, HOLDER_A);
  await insertHolder(postgres.adminPool, TENANT_B, HOLDER_B);
  database = postgres.createAppDatabase(8);
  keys = new PersonKeyUpkeep(
    new DevelopmentKeyPort(new Uint8Array(32).fill(5)),
    new DrizzlePersonDataKeyStore(),
    quiet,
  );
  encryption = new ColumnEncryption(keys, quiet);
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(async () => {
  await postgres.adminPool.query('delete from person_data_key');
});

describe('person data key rotation and tombstone on Postgres', () => {
  it('lists, per tenant, who still has a live key under a wrapping key', async () => {
    await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));
    await database.withScope(SCOPE_A, (tx) => keys.rotate(tx, PERSON_1));
    await database.withScope(SCOPE_B, (tx) => keys.forSubject(tx, PERSON_2));
    const { rows } = await postgres.adminPool.query<{ wrapping_key_id: string }>(
      'select distinct wrapping_key_id from person_data_key',
    );
    const root = rows[0]?.wrapping_key_id ?? '';

    expect(await database.withScope(SCOPE_A, (tx) => keys.subjectsWrappedBy(tx, root))).toEqual([
      PERSON_1,
    ]);
  });

  describe('rotation and versions', () => {
    it('rotates the data key: old values stay readable, new ones use the new current key', async () => {
      const old = await database.withScope(SCOPE_A, (tx) =>
        encryption.encryptText(tx, { subjectId: PERSON_1, text: 'before', binding: BINDING }),
      );

      const { keyId } = await database.withScope(SCOPE_A, (tx) => keys.rotate(tx, PERSON_1));

      expect(await rowCount()).toBe(2);
      expect(await rowCount('is_current')).toBe(1);
      expect(await rowCount(`is_current and key_id = '${keyId}'`)).toBe(1);
      expect(
        await database.withScope(SCOPE_A, (tx) =>
          encryption.decryptText(tx, { subjectId: PERSON_1, envelope: old, binding: BINDING }),
        ),
      ).toBe('before');
      expect((await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1))).keyId).toBe(
        keyId,
      );
    });

    it('simultaneous rotations leave exactly one current key and every returned key exists', async () => {
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));

      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          database.withScope(SCOPE_A, (tx) => keys.rotate(tx, PERSON_1)),
        ),
      );

      expect(await rowCount('is_current')).toBe(1);
      for (const { keyId } of results) {
        expect(await rowCount(`key_id = '${keyId}'`)).toBe(1);
      }
    });

    it('erasure tombstones every version and nothing else', async () => {
      const first = await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));
      await database.withScope(SCOPE_A, (tx) => keys.rotate(tx, PERSON_1));
      await database.withScope(SCOPE_A, (tx) => keys.rotate(tx, PERSON_1));
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_2));

      expect(await database.withScope(SCOPE_A, (tx) => keys.destroy(tx, PERSON_1))).toBe(
        'destroyed',
      );

      expect(await rowCount(`subject_id = '${PERSON_1}'`)).toBe(3);
      expect(
        await rowCount(
          `subject_id = '${PERSON_1}' and destroyed_at is not null and wrapped_key is null`,
        ),
      ).toBe(3);
      expect(await rowCount(`subject_id = '${PERSON_2}' and destroyed_at is null`)).toBe(1);
      await expect(
        database.withScope(SCOPE_A, (tx) => keys.byKeyId(tx, first.keyId, PERSON_1)),
      ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed });
    });

    it('refuses a second current key for one person in the database itself', async () => {
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));

      const message = await failureMessage(
        postgres.adminPool.query(
          `insert into person_data_key (tenant_id, owner_org_id, subject_id, wrapping_key_id, wrapped_key)
           values ($1, $3, $2, 'dev:x', decode(repeat('ab', 60), 'hex'))`,
          [TENANT_A, PERSON_1, HOLDER_A],
        ),
      );

      expect(message).toContain('person_data_key_current_uq');
    });
  });

  describe('master-key rotation', () => {
    it('after a root rotation the old keys still unwrap, a re-wrap moves them, and the retired root can then go', async () => {
      const root1 = new Uint8Array(32).fill(5);
      const root2 = new Uint8Array(32).fill(6);
      const value = await database.withScope(SCOPE_A, (tx) =>
        encryption.encryptText(tx, { subjectId: PERSON_1, text: SECRET, binding: BINDING }),
      );
      const rotated = new PersonKeyUpkeep(
        new DevelopmentKeyPort(root2, [root1]),
        new DrizzlePersonDataKeyStore(),
        quiet,
      );
      const rotatedEncryption = new ColumnEncryption(rotated, quiet);

      expect(
        await database.withScope(SCOPE_A, (tx) =>
          rotatedEncryption.decryptText(tx, {
            subjectId: PERSON_1,
            envelope: value,
            binding: BINDING,
          }),
        ),
      ).toBe(SECRET);
      expect(await database.withScope(SCOPE_A, (tx) => rotated.rewrap(tx, PERSON_1))).toBe(1);
      expect(await database.withScope(SCOPE_A, (tx) => rotated.rewrap(tx, PERSON_1))).toBe(0);

      const onlyNewRoot = new ColumnEncryption(
        new PersonKeyUpkeep(new DevelopmentKeyPort(root2), new DrizzlePersonDataKeyStore(), quiet),
        quiet,
      );
      expect(
        await database.withScope(SCOPE_A, (tx) =>
          onlyNewRoot.decryptText(tx, { subjectId: PERSON_1, envelope: value, binding: BINDING }),
        ),
      ).toBe(SECRET);
    });
  });

  describe('the tombstone is one-way (trigger)', () => {
    async function destroyed(): Promise<void> {
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));
      await database.withScope(SCOPE_A, (tx) => keys.destroy(tx, PERSON_1));
    }

    it.each([
      ['reviving it (destroyed_at back to NULL)', `update person_data_key set destroyed_at = null`],
      [
        'putting a wrapped key back',
        `update person_data_key set wrapping_key_id = 'dev:x', wrapped_key = decode(repeat('ab', 60), 'hex')`,
      ],
      [
        'reviving it with both',
        `update person_data_key set destroyed_at = null, wrapping_key_id = 'dev:x', wrapped_key = decode(repeat('ab', 60), 'hex')`,
      ],
      ['changing it at all', `update person_data_key set is_current = false`],
    ])('refuses %s, even for the schema owner', async (_name, statement) => {
      await destroyed();

      const message = await failureMessage(postgres.adminPool.query(statement));

      expect(message).toContain('crypto-shredding is one-way');
      expect(await rowCount('destroyed_at is not null and wrapped_key is null')).toBe(1);
    });

    it('refuses the same updates from the runtime role', async () => {
      await destroyed();

      const message = await failureMessage(
        database.withScope(SCOPE_A, (tx) =>
          tx.execute(sql`update person_data_key set destroyed_at = null`),
        ),
      );

      expect(message).toContain('crypto-shredding is one-way');
    });

    it('never lets the identity columns change on a live key', async () => {
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));

      for (const statement of [
        `update person_data_key set key_id = gen_random_uuid()`,
        `update person_data_key set subject_id = gen_random_uuid()`,
        `update person_data_key set created_at = now() - interval '1 day'`,
      ]) {
        expect(await failureMessage(postgres.adminPool.query(statement))).toContain('immutable');
      }
    });

    it('still allows a re-wrap and a rotation retire of a live key', async () => {
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));

      await postgres.adminPool.query(`update person_data_key set wrapping_key_id = 'dev:other'`);
      await postgres.adminPool.query(`update person_data_key set is_current = false`);

      expect(await rowCount(`wrapping_key_id = 'dev:other' and not is_current`)).toBe(1);
    });
  });
});
