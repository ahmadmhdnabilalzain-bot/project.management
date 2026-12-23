import type { SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { CRYPTO_ERROR_REASONS } from '../src/platform/crypto/crypto.errors.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import type { Database } from '../src/platform/database/database.js';
import { waitForLockWait } from './support/lock-wait.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { failureMessage } from './support/tenancy-database.js';

import { HOLDER_A, HOLDER_B, insertHolder } from './support/key-holder-fixture.js';
import { PersonKeyUpkeep } from '../src/platform/crypto/person-key-upkeep.js';
const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SCOPE_A = { tenantId: TENANT_A, partyOrgId: HOLDER_A };
const SCOPE_B = { tenantId: TENANT_B, partyOrgId: HOLDER_B };
const holderOf = (tenant: string): string => (tenant === TENANT_A ? HOLDER_A : HOLDER_B);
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

/** The same transaction, waiting for `pause` before an UPDATE runs: holds `destroy` between its two statements. */
function beforeUpdate(tx: TenantTransaction, pause: () => Promise<void>): TenantTransaction {
  return new Proxy(tx, {
    get(target, property) {
      if (property !== 'update') {
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? (value.bind(target) as unknown) : value;
      }
      return (table: Parameters<TenantTransaction['update']>[0]) => ({
        set: (values: Record<string, unknown>) => ({
          where: (condition: SQL | undefined) => ({
            returning: async (fields: Record<string, PgColumn>) => {
              await pause();
              return target.update(table).set(values).where(condition).returning(fields);
            },
          }),
        }),
      });
    },
  });
}

describe('person data keys on Postgres', () => {
  it('creates the key on first use, stores it wrapped, and decrypts in a later transaction', async () => {
    const stored = await database.withScope(SCOPE_A, (tx) =>
      encryption.encryptText(tx, { subjectId: PERSON_1, text: SECRET, binding: BINDING }),
    );

    const text = await database.withScope(SCOPE_A, (tx) =>
      encryption.decryptText(tx, { subjectId: PERSON_1, envelope: stored, binding: BINDING }),
    );

    expect(text).toBe(SECRET);
    expect(await rowCount()).toBe(1);
    const { rows } = await postgres.adminPool.query<{
      wrapped_key: Buffer;
      wrapping_key_id: string;
    }>('select wrapped_key, wrapping_key_id from person_data_key');
    expect(rows[0]?.wrapping_key_id).toMatch(/^dev:/);
    expect(rows[0]?.wrapped_key).toHaveLength(60);
  });

  it('keeps the plaintext and the plain data key out of the database', async () => {
    const material = await database.withScope(SCOPE_A, async (tx) => {
      const key = await keys.forSubject(tx, PERSON_1);
      return Buffer.from(key.keyMaterial);
    });
    const { rows } = await postgres.adminPool.query<{ wrapped_key: Buffer }>(
      'select wrapped_key from person_data_key',
    );

    expect(rows[0]?.wrapped_key.includes(material)).toBe(false);
  });

  it('gives one key to ten simultaneous first uses', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        database.withScope(SCOPE_A, async (tx) => {
          const key = await keys.forSubject(tx, PERSON_1);
          return `${key.keyId}:${Buffer.from(key.keyMaterial).toString('hex')}`;
        }),
      ),
    );

    expect(new Set(results).size).toBe(1);
    expect(await rowCount()).toBe(1);
  });

  it('rolls the key back with the caller transaction', async () => {
    await expect(
      database.withScope(SCOPE_A, async (tx) => {
        await keys.forSubject(tx, PERSON_1);
        throw new Error('caller fails');
      }),
    ).rejects.toThrow('caller fails');

    expect(await rowCount()).toBe(0);
  });

  it('does not let another tenant find or read a key by id', async () => {
    const stored = await database.withScope(SCOPE_A, (tx) =>
      encryption.encryptText(tx, { subjectId: PERSON_1, text: SECRET, binding: BINDING }),
    );

    await expect(
      database.withScope(SCOPE_B, (tx) =>
        encryption.decrypt(tx, { subjectId: PERSON_1, envelope: stored, binding: BINDING }),
      ),
    ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyNotFound });
  });

  it('gives the same person id in two tenants two independent keys', async () => {
    const [a, b] = await Promise.all(
      [TENANT_A, TENANT_B].map((tenant) =>
        database.withScope(
          { tenantId: tenant, partyOrgId: holderOf(tenant) },
          async (tx) => (await keys.forSubject(tx, PERSON_1)).keyId,
        ),
      ),
    );

    expect(a).not.toBe(b);
    expect(await rowCount()).toBe(2);
  });

  it('refuses a statement with no tenant bound (RLS) and a key row written for another tenant', async () => {
    await expect(
      database.withScope(SCOPE_A, (tx) =>
        tx.execute(
          sql`insert into person_data_key (tenant_id, owner_org_id, subject_id, wrapping_key_id, wrapped_key)
              values (${TENANT_B}, ${HOLDER_B}, ${PERSON_1}, 'dev:x', decode(repeat('ab', 60), 'hex'))`,
        ),
      ),
    ).rejects.toThrow();
    expect(await rowCount()).toBe(0);
  });

  describe('crypto-shredding', () => {
    it('destroys the wrapped key, keeps a tombstone, and the data can no longer be read', async () => {
      const stored = await database.withScope(SCOPE_A, (tx) =>
        encryption.encryptText(tx, { subjectId: PERSON_1, text: SECRET, binding: BINDING }),
      );

      const outcome = await database.withScope(SCOPE_A, (tx) => keys.destroy(tx, PERSON_1));

      expect(outcome).toBe('destroyed');
      const { rows } = await postgres.adminPool.query<{
        wrapped_key: Buffer | null;
        wrapping_key_id: string | null;
        destroyed_at: Date | null;
      }>('select wrapped_key, wrapping_key_id, destroyed_at from person_data_key');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.wrapped_key).toBeNull();
      expect(rows[0]?.wrapping_key_id).toBeNull();
      expect(rows[0]?.destroyed_at).toBeInstanceOf(Date);
      await expect(
        database.withScope(SCOPE_A, (tx) =>
          encryption.decrypt(tx, { subjectId: PERSON_1, envelope: stored, binding: BINDING }),
        ),
      ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed });
      await expect(
        database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1)),
      ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed });
      expect(await database.withScope(SCOPE_A, (tx) => keys.destroy(tx, PERSON_1))).toBe(
        'already_destroyed',
      );
    });

    it('erasing a person with no key yet tombstones them, so a later first use cannot mint a key', async () => {
      expect(await database.withScope(SCOPE_A, (tx) => keys.destroy(tx, PERSON_1))).toBe(
        'tombstoned_without_key',
      );

      await expect(
        database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1)),
      ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed });
      expect(await rowCount('destroyed_at is not null and wrapped_key is null')).toBe(1);
      expect(await rowCount()).toBe(1);
    });

    it('erasure racing a first use never leaves a live key behind', async () => {
      for (let round = 0; round < 10; round += 1) {
        const person = `eeeeeeee-eeee-4eee-8eee-${String(round).padStart(12, '0')}`;
        const settled = await Promise.allSettled([
          database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, person)),
          database.withScope(SCOPE_A, (tx) => keys.destroy(tx, person)),
        ]);

        expect(settled[1].status).toBe('fulfilled');
        // Whichever order they ran in, the person ends tombstoned.
        expect(await rowCount(`subject_id = '${person}' and destroyed_at is not null`)).toBe(1);
        await expect(
          database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, person)),
        ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed });
      }
    });

    it('erasure racing a rotation never leaves a live key behind', async () => {
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));
      let open = (): void => undefined;
      const gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      let reached = (): void => undefined;
      const atGate = new Promise<void>((resolve) => {
        reached = resolve;
      });

      const erasure = database.withScope(SCOPE_A, (tx) =>
        keys.destroy(
          beforeUpdate(tx, () => {
            reached();
            return gate;
          }),
          PERSON_1,
        ),
      );
      await atGate;
      const rotation = database.withScope(SCOPE_A, (tx) => keys.rotate(tx, PERSON_1));
      // The rotation blocks on the person's lock until the erasure commits.
      await waitForLockWait(postgres.adminPool, rotation);
      open();
      const [erased, rotated] = await Promise.allSettled([erasure, rotation]);

      expect(erased.status).toBe('fulfilled');
      expect(rotated).toMatchObject({
        status: 'rejected',
        reason: { reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed },
      });
      expect(await rowCount('destroyed_at is null')).toBe(0);
    });

    it('destroys a live earlier key when the person has no current one', async () => {
      // The state a swallowed failure could leave: retired, with no successor. Erasure must not rely
      // on there being a current row.
      const store = new DrizzlePersonDataKeyStore();
      const first = await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));
      await database.withScope(SCOPE_A, (tx) => store.retireCurrent(tx, PERSON_1, first.keyId));

      const result = await database.withScope(SCOPE_A, (tx) => store.destroy(tx, PERSON_1));

      expect(result).toEqual({ outcome: 'destroyed', keyIds: [first.keyId] });
      expect(await rowCount('wrapped_key is not null')).toBe(0);
      expect(await rowCount('is_current and destroyed_at is not null')).toBe(1);
      const read = database.withScope(SCOPE_A, (tx) => keys.byKeyId(tx, first.keyId, PERSON_1));
      expect(await failureMessage(read)).toContain('destroyed');
    });

    it('keeps the current key when a rotation fails to wrap and the caller commits anyway', async () => {
      const first = await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));
      const port = new DevelopmentKeyPort(new Uint8Array(32).fill(5));
      vi.spyOn(port, 'wrapDataKey').mockRejectedValue(new Error('key service is down'));
      const failing = new PersonKeyUpkeep(port, new DrizzlePersonDataKeyStore(), quiet);

      await database.withScope(SCOPE_A, async (tx) => {
        await expect(failing.rotate(tx, PERSON_1)).rejects.toThrow('key service is down');
      });

      expect(await rowCount(`is_current and key_id = '${first.keyId}'`)).toBe(1);
      expect(await database.withScope(SCOPE_A, (tx) => keys.destroy(tx, PERSON_1))).toBe(
        'destroyed',
      );
      expect(await rowCount('wrapped_key is not null')).toBe(0);
    });

    it('leaves another person untouched', async () => {
      const stored = await database.withScope(SCOPE_A, (tx) =>
        encryption.encryptText(tx, { subjectId: PERSON_2, text: SECRET, binding: BINDING }),
      );
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));

      await database.withScope(SCOPE_A, (tx) => keys.destroy(tx, PERSON_1));

      expect(
        await database.withScope(SCOPE_A, (tx) =>
          encryption.decryptText(tx, { subjectId: PERSON_2, envelope: stored, binding: BINDING }),
        ),
      ).toBe(SECRET);
    });
  });

  describe('rotation', () => {
    const OLD_ROOT = new Uint8Array(32).fill(5);
    const NEW_ROOT = new Uint8Array(32).fill(6);

    it('empties the list of people under the old root once they are re-wrapped', async () => {
      await database.withScope(SCOPE_A, async (tx) => {
        await keys.forSubject(tx, PERSON_1);
        await keys.forSubject(tx, PERSON_2);
      });
      const oldRoot = new DevelopmentKeyPort(OLD_ROOT).wrappingKeyId;
      const rotated = new PersonKeyUpkeep(
        new DevelopmentKeyPort(NEW_ROOT, [OLD_ROOT]),
        new DrizzlePersonDataKeyStore(),
        quiet,
      );
      const waiting = () =>
        database.withScope(SCOPE_A, (tx) => rotated.subjectsWrappedBy(tx, oldRoot));

      expect([...(await waiting())].sort()).toEqual([PERSON_1, PERSON_2]);
      for (const person of await waiting()) {
        await database.withScope(SCOPE_A, (tx) => rotated.rewrap(tx, person));
      }

      expect(await waiting()).toEqual([]);
    });

    it('creates exactly one new key when two rotations run at once', async () => {
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));
      // The first to take the person's lock holds it, so the second has read the same current key
      // by the time it can retire it: the overlap a double click or two workers would cause.
      // Only the holder waits here: the other rotation reaches its own UPDATE after the commit.
      let overlap: Promise<void> | undefined;
      const rotations: Promise<{ readonly keyId: string }>[] = [];
      const pause = () =>
        (overlap ??= waitForLockWait(postgres.adminPool, Promise.race(rotations)));
      const rotate = () =>
        database.withScope(SCOPE_A, (tx) => keys.rotate(beforeUpdate(tx, pause), PERSON_1));
      rotations.push(rotate(), rotate());

      const [first, second] = await Promise.all(rotations);

      expect(first?.keyId).toBe(second?.keyId);
      expect(await rowCount()).toBe(2);
      expect(await rowCount('is_current')).toBe(1);
    });
  });

  describe('database guards', () => {
    it('refuses DELETE and an UPDATE of the id columns for the runtime role', async () => {
      await database.withScope(SCOPE_A, (tx) => keys.forSubject(tx, PERSON_1));

      for (const statement of [
        sql`delete from person_data_key`,
        sql`update person_data_key set key_id = gen_random_uuid()`,
        sql`update person_data_key set subject_id = gen_random_uuid()`,
      ]) {
        const message = await failureMessage(
          database.withScope(SCOPE_A, (tx) => tx.execute(statement)),
        );
        expect(message.toLowerCase()).toContain('permission denied');
      }
      expect(await rowCount()).toBe(1);
    });

    it('refuses a half-destroyed row and an oversized wrapped key', async () => {
      const insert = (columns: string): Promise<unknown> =>
        postgres.adminPool.query(
          `insert into person_data_key (tenant_id, owner_org_id, subject_id, ${columns.split('|')[0] ?? ''}) values ($1, $3, $2, ${columns.split('|')[1] ?? ''})`,
          [TENANT_A, PERSON_1, HOLDER_A],
        );

      await expect(insert("wrapping_key_id|'dev:x'")).rejects.toThrow(/person_data_key_state/);
      await expect(
        insert(
          "wrapping_key_id, wrapped_key, destroyed_at|'dev:x', decode(repeat('ab', 60), 'hex'), now()",
        ),
      ).rejects.toThrow(/person_data_key_state/);
      await expect(
        insert("wrapping_key_id, wrapped_key|'dev:x', decode(repeat('ab', 600), 'hex')"),
      ).rejects.toThrow(/person_data_key_wrapped_size/);
    });

    it('is a classified TEN table that passes the RLS fitness rules, with FORCE row security', async () => {
      const { rows } = await postgres.adminPool.query(
        `select relrowsecurity as enabled, relforcerowsecurity as forced from pg_class where relname = 'person_data_key'`,
      );

      expect(rows).toEqual([{ enabled: true, forced: true }]);
      expect(await findRlsViolations(postgres.adminPool, REVIEWED_RLS_OPTIONS)).toEqual([]);
    });

    it('gives the workflow engine roles no access to the keys', async () => {
      // `has_*_privilege` follows role membership and PUBLIC, not only direct grants.
      const { rows } = await postgres.adminPool.query(
        `select role, privilege
           from unnest(array['pm_timer', 'pm_workflow_definer']) as role
          cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
                                  'REFERENCES', 'TRIGGER']) as privilege
          where has_table_privilege(role, 'public.person_data_key', privilege)
             or (privilege in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                 and has_any_column_privilege(role, 'public.person_data_key', privilege))`,
      );

      expect(rows).toEqual([]);
    });
  });
});
