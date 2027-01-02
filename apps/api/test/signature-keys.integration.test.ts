import { randomUUID } from 'node:crypto';
import { checkSeal, sealMessage } from '@pm/signature-core';
import { sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  NoActiveSealKeyError,
  SealKeyNotReplacedError,
  SignatureKeys,
  SignatureKeyStateError,
} from '../src/modules/signatures/signature-keys.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { hashState } from '../src/platform/audit/canonical-json.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import type { KeyPort } from '../src/platform/crypto/key-port.js';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { waitForLockWait } from './support/lock-wait.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';

/** Seal keys (signatures design 5.2 and 5.3): one active per tenant, every public key kept. */
/** New tenants for each test: the audit log is append-only, so nothing is cleared between tests. */
let TENANT: string;
let OTHER_TENANT: string;
const ADMIN = 'a3333333-3333-4333-8333-333333333333';
const EVIDENCE = new Uint8Array(32).fill(5);

let postgres: PostgresFixture;
let database: Database;
let clock: Date;

const port = new DevelopmentKeyPort(new Uint8Array(32).fill(1));
const keys = (keyPort: KeyPort = port) =>
  new SignatureKeys({
    database,
    keyPort,
    audit: new AuditWriter(),
    now: () => clock,
    logger: pino({ level: 'silent' }),
  });

const rows = async () =>
  (
    await postgres.adminPool.query<{ kid: string; status: string; tenant_id: string }>(
      'select kid, status, tenant_id from signature_key where tenant_id = $1 order by epoch',
      [TENANT],
    )
  ).rows;
const statuses = async () => (await rows()).map((row) => row.status);
const audited = async () =>
  (
    await postgres.adminPool.query<{ action: string }>(
      'select action from audit_event where tenant_id = $1 order by seq',
      [TENANT],
    )
  ).rows.map((row) => row.action);

/** A key provider that cannot be reached, and counts how often it was asked. */
function downPort() {
  const asked: string[] = [];
  const down: KeyPort = Object.assign(Object.create(port) as KeyPort, {
    publicKey: (kid: string) => {
      asked.push(kid);
      return Promise.reject(new Error('provider down'));
    },
  });
  return { down, asked };
}

const verifies = async (kid: string, signature: Uint8Array) => {
  const found = await database.withTenant(TENANT, (tx) => keys().find(tx, kid));
  return checkSeal(found?.publicKey, EVIDENCE, signature).ok;
};
const sealWithActive = async () =>
  database.withTenant(TENANT, async (tx) => {
    const active = await keys().lockActive(tx);
    return { kid: active.kid, signature: await port.sign(active.kid, sealMessage(EVIDENCE)) };
  });

beforeAll(async () => {
  postgres = await startPostgres();
  const settings = { poolMax: 4, connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 };
  database = new Database(
    createPool({ url: postgres.urlFor('pm_app'), ...settings }, (error) => {
      throw error;
    }),
    settings.statementTimeoutMs,
  );
});

beforeEach(async () => {
  clock = new Date('2026-12-22T08:00:00.000Z');
  [TENANT, OTHER_TENANT] = [randomUUID(), randomUUID()];
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'A'), ($2, 'B')`, [
    TENANT,
    OTHER_TENANT,
  ]);
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await postgres.stop();
});

describe('the first key', () => {
  it('is made once per tenant, however many ask at the same time', async () => {
    const found = await Promise.all([1, 2, 3].map(() => keys().ensureActive(TENANT)));
    expect(new Set(found.map((key) => key.kid))).toEqual(new Set([`seal.${TENANT}.1`]));
    expect(await statuses()).toEqual(['active']);
    expect(await audited()).toEqual(['signature_key.created']);
  });

  it('seals what its stored public key verifies', async () => {
    await keys().ensureActive(TENANT);
    const { kid, signature } = await sealWithActive();
    expect(await verifies(kid, signature)).toBe(true);
  });

  it('is another for another tenant, which cannot see the first', async () => {
    const mine = await keys().ensureActive(TENANT);
    const theirs = await keys().ensureActive(OTHER_TENANT);
    expect(theirs.publicKey.x).not.toBe(mine.publicKey.x);
    expect(await database.withTenant(OTHER_TENANT, (tx) => keys().find(tx, mine.kid))).toBe(
      undefined,
    );
  });
});

describe('rotation', () => {
  it('retires the old key, which still verifies what it sealed and seals no more', async () => {
    await keys().ensureActive(TENANT);
    const old = await sealWithActive();
    const next = await keys().rotate(TENANT, ADMIN);
    expect(next.kid).toBe(`seal.${TENANT}.2`);
    expect(await statuses()).toEqual(['retired', 'active']);
    expect((await sealWithActive()).kid).toBe(next.kid);
    expect(await verifies(old.kid, old.signature)).toBe(true);
    expect(await audited()).toEqual([
      'signature_key.created',
      'signature_key.retired',
      'signature_key.created',
    ]);
  });

  it('makes one new key when two rotate at once', async () => {
    await keys().ensureActive(TENANT);
    await Promise.all([keys().rotate(TENANT, ADMIN), keys().rotate(TENANT, ADMIN)]);
    expect(await statuses()).toEqual(['retired', 'active']);
  });

  it('waits for a seal that is being committed', async () => {
    await keys().ensureActive(TENANT);
    const order: string[] = [];
    let rotating: Promise<unknown> = Promise.resolve();
    await database.withTenant(TENANT, async (tx) => {
      await keys().lockActive(tx);
      rotating = keys()
        .rotate(TENANT, ADMIN)
        .then(() => order.push('rotated'));
      await waitForLockWait(postgres.adminPool, rotating);
      order.push('sealed');
    });
    await rotating;
    expect(order).toEqual(['sealed', 'rotated']);
  });

  it('gives a seal that waited on a rotation the new key', async () => {
    const first = await keys().ensureActive(TENANT);
    const rotation = await postgres.adminPool.connect();
    await rotation.query('begin');
    await rotation.query(
      `update signature_key set status = 'retired', retired_at = now() where kid = $1`,
      [first.kid],
    );
    await rotation.query(
      `insert into signature_key (tenant_id, purpose, epoch, kid, alg, public_key, provider_ref)
       values ($1, 'signature.seal', 2, 'seal.next.2', 'EdDSA', repeat('A', 43), 'x')`,
      [TENANT],
    );
    const sealing = database.withTenant(TENANT, (tx) => keys().lockActive(tx));
    await waitForLockWait(postgres.adminPool, sealing);
    await rotation.query('commit');
    rotation.release();
    expect((await sealing).kid).toBe('seal.next.2');
  });

  it('keeps the old key active when the provider cannot make a new one', async () => {
    await keys().ensureActive(TENANT);
    const { down } = downPort();
    await expect(keys(down).rotate(TENANT, ADMIN)).rejects.toThrow('provider down');
    expect(await statuses()).toEqual(['active']);
  });

  it.each([
    ['now', (service: SignatureKeys, tenant: string) => service.rotate(tenant, ADMIN)],
    ['the first key', (service: SignatureKeys, tenant: string) => service.ensureActive(tenant)],
    ['what is due', (service: SignatureKeys, tenant: string) => service.rotateIfDue(tenant)],
    [
      'a compromise',
      (service: SignatureKeys, tenant: string) =>
        service.markCompromised(tenant, 'seal.x.1', clock, ADMIN),
    ],
  ])(
    'of a tenant that does not exist is refused before the provider is asked: %s',
    async (_name, run) => {
      const { down, asked } = downPort();
      await expect(run(keys(down), randomUUID())).rejects.toThrow(SignatureKeyStateError);
      expect(asked).toEqual([]);
    },
  );

  it('refuses a public key that would accept seals nobody made', async () => {
    const weak: KeyPort = Object.assign(Object.create(port) as KeyPort, {
      publicKey: () => Promise.resolve(Uint8Array.from([1, ...new Uint8Array(31)])),
    });
    await expect(keys(weak).ensureActive(TENANT)).rejects.toThrow(/small order/);
    expect(await statuses()).toEqual([]);
  });

  it('retires on the database clock, after a seal it had to wait for', async () => {
    await keys().ensureActive(TENANT);
    let rotating: Promise<unknown> = Promise.resolve();
    let signedAt = new Date(0);
    await database.withTenant(TENANT, async (tx) => {
      await keys().lockActive(tx);
      rotating = keys().rotate(TENANT, ADMIN);
      await new Promise((resolve) => setTimeout(resolve, 500));
      // The signing time of a seal: read after the lock, as late as a sealer can.
      signedAt = (await keys().lockActive(tx)).signedAt;
    });
    await rotating;
    const old = await database.withTenant(TENANT, (tx) => keys().find(tx, `seal.${TENANT}.1`));
    expect(old?.retiredAt?.getTime()).toBeGreaterThanOrEqual(signedAt.getTime());
    expect(Math.abs(signedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it('is due after twelve months and not a day before', async () => {
    await keys().ensureActive(TENANT);
    clock = new Date('2027-12-21T08:00:00.000Z');
    expect(await keys().rotateIfDue(TENANT)).toBeUndefined();
    clock = new Date('2027-12-22T08:00:00.000Z');
    expect((await keys().rotateIfDue(TENANT))?.kid).toBe(`seal.${TENANT}.2`);
    expect(await keys().rotateIfDue(TENANT)).toBeUndefined();
  });
});

describe('compromise', () => {
  const at = new Date('2026-12-21T00:00:00.000Z');

  it('of the active key marks it and makes a new one to seal with', async () => {
    const first = await keys().ensureActive(TENANT);
    const active = await keys().markCompromised(TENANT, first.kid, at, ADMIN);
    expect(active.kid).toBe(`seal.${TENANT}.2`);
    expect(await statuses()).toEqual(['compromised', 'active']);
    const found = await database.withTenant(TENANT, (tx) => keys().find(tx, first.kid));
    expect(found).toMatchObject({ status: 'compromised', compromisedAt: at });
    expect(await audited()).toContain('signature_key.compromised');
  });

  it('of a retired key leaves the active one alone', async () => {
    const first = await keys().ensureActive(TENANT);
    const second = await keys().rotate(TENANT, ADMIN);
    expect((await keys().markCompromised(TENANT, first.kid, at, ADMIN)).kid).toBe(second.kid);
    expect(await statuses()).toEqual(['compromised', 'active']);
  });

  it('is refused for an unknown key, a later time and a time still to come', async () => {
    const first = await keys().ensureActive(TENANT);
    const soon = new Date(clock.getTime() + 1000);
    await expect(keys().markCompromised(TENANT, first.kid, soon, ADMIN)).rejects.toThrow(
      SignatureKeyStateError,
    );
    await expect(keys().markCompromised(TENANT, 'seal.none.1', at, ADMIN)).rejects.toThrow(
      SignatureKeyStateError,
    );
    await keys().markCompromised(TENANT, first.kid, at, ADMIN);
    await expect(
      keys().markCompromised(TENANT, first.kid, new Date(at.getTime() + 1), ADMIN),
    ).rejects.toThrow(SignatureKeyStateError);
  });

  it('can be found to have begun earlier, which is another audit event', async () => {
    const first = await keys().ensureActive(TENANT);
    await keys().markCompromised(TENANT, first.kid, at, ADMIN);
    const earlier = new Date('2026-12-01T00:00:00.000Z');
    await keys().markCompromised(TENANT, first.kid, earlier, ADMIN);
    const found = await database.withTenant(TENANT, (tx) => keys().find(tx, first.kid));
    expect(found?.compromisedAt).toEqual(earlier);
    expect(await statuses()).toEqual(['compromised', 'active']);
    const { rows: events } = await postgres.adminPool.query<{ before: string; after: string }>(
      `select before_hash as before, after_hash as after from audit_event
       where tenant_id = $1 and action = 'signature_key.compromised' order by seq`,
      [TENANT],
    );
    expect(events.map((event) => [event.before, event.after])).toEqual([
      [hashState({ compromisedAt: null }), hashState({ compromisedAt: at.toISOString() })],
      [
        hashState({ compromisedAt: at.toISOString() }),
        hashState({ compromisedAt: earlier.toISOString() }),
      ],
    ]);
  });

  it('is marked while the key store is down, and nothing seals until a new key exists', async () => {
    const first = await keys().ensureActive(TENANT);
    const { down } = downPort();
    await expect(keys(down).markCompromised(TENANT, first.kid, at, ADMIN)).rejects.toThrow(
      SealKeyNotReplacedError,
    );
    expect(await statuses()).toEqual(['compromised']);
    expect(await audited()).toContain('signature_key.compromised');
    await expect(sealWithActive()).rejects.toMatchObject({
      name: 'NoActiveSealKeyError',
      code: 'SIGNATURE_KEY_UNAVAILABLE',
    });
    await expect(database.withTenant(TENANT, (tx) => keys().lockActive(tx))).rejects.toThrow(
      NoActiveSealKeyError,
    );

    // The same request again, once the store answers: one mark, and now the new key.
    const next = await keys().markCompromised(TENANT, first.kid, at, ADMIN);
    expect(next.kid).toBe(`seal.${TENANT}.2`);
    expect((await audited()).filter((a) => a === 'signature_key.compromised')).toHaveLength(1);
  });

  it.each([
    ['the scheduled job', () => keys().rotateIfDue(TENANT)],
    ['a rotation', () => keys().rotate(TENANT, ADMIN)],
  ])('is repaired by %s once the key store answers, with one new key', async (_name, run) => {
    const first = await keys().ensureActive(TENANT);
    await expect(
      keys(downPort().down).markCompromised(TENANT, first.kid, at, ADMIN),
    ).rejects.toThrow(SealKeyNotReplacedError);
    expect((await run())?.kid).toBe(`seal.${TENANT}.2`);
    expect(await statuses()).toEqual(['compromised', 'active']);
  });

  it('is audited with the person who marked it', async () => {
    const first = await keys().ensureActive(TENANT);
    await keys().markCompromised(TENANT, first.kid, at, ADMIN);
    const { rows: events } = await postgres.adminPool.query(
      `select action, actor_type, actor_id from audit_event where tenant_id = $1 order by seq`,
      [TENANT],
    );
    expect(events).toEqual([
      { action: 'signature_key.created', actor_type: 'system', actor_id: null },
      { action: 'signature_key.compromised', actor_type: 'user', actor_id: ADMIN },
      { action: 'signature_key.created', actor_type: 'user', actor_id: ADMIN },
    ]);
  });
});

/** The database holds these for every caller, the schema owner included. */
describe('what the database refuses', () => {
  // Every statement is aimed at this test's tenant, `$1`.
  // The constraint names the guard that fired, so that one guard cannot hide another's absence.
  const refuses = async (statement: string, constraint: string) =>
    expect(postgres.adminPool.query(statement, [TENANT])).rejects.toMatchObject({ constraint });

  it.each([
    [
      'another public key',
      'signature_key_identity_immutable',
      `update signature_key set public_key = repeat('A', 43) where tenant_id = $1`,
    ],
    [
      'another key id',
      'signature_key_identity_immutable',
      `update signature_key set kid = 'seal.x.9' where tenant_id = $1`,
    ],
    ['a delete', 'signature_key_no_delete', 'delete from signature_key where tenant_id = $1'],
    [
      'a retirement without its time',
      'signature_key_state',
      `update signature_key set status = 'retired' where tenant_id = $1`,
    ],
    [
      'an active key with a retirement time',
      'signature_key_state',
      `update signature_key set retired_at = now() where tenant_id = $1`,
    ],
    [
      'a key born retired',
      'signature_key_born_active',
      `insert into signature_key (tenant_id, purpose, epoch, kid, alg, public_key, provider_ref,
         status, retired_at)
       values ($1, 'signature.seal', 9, 'seal.x.9', 'EdDSA', repeat('A', 43), 'x',
         'retired', now())`,
    ],
    [
      'a second active key',
      'signature_key_active_uq',
      `insert into signature_key (tenant_id, purpose, epoch, kid, alg, public_key, provider_ref)
       values ($1, 'signature.seal', 9, 'seal.x.9', 'EdDSA', repeat('A', 43), 'x')`,
    ],
  ])('%s', async (_name, constraint, statement) => {
    await keys().ensureActive(TENANT);
    await refuses(statement, constraint);
  });

  it('a retired or compromised key that returns, or a retirement that moves', async () => {
    const first = await keys().ensureActive(TENANT);
    await keys().rotate(TENANT, ADMIN);
    const firstRow = 'where epoch = 1 and tenant_id = $1';
    await refuses(
      `update signature_key set status = 'active', retired_at = null ${firstRow}`,
      'signature_key_forward_only',
    );
    await refuses(
      `update signature_key set retired_at = now() ${firstRow}`,
      'signature_key_forward_only',
    );
    await keys().markCompromised(TENANT, first.kid, new Date('2026-12-21T00:00:00Z'), ADMIN);
    for (const change of [
      `compromised_at = now()`,
      `compromised_at = null`,
      `status = 'retired', compromised_at = null`,
      `retired_at = now()`,
    ]) {
      await refuses(`update signature_key set ${change} ${firstRow}`, 'signature_key_forward_only');
    }
  });

  it('a truncate, even by the schema owner', async () => {
    await keys().ensureActive(TENANT);
    await expect(postgres.adminPool.query('truncate signature_key')).rejects.toThrow(
      /referenced in a foreign key/,
    );
    // Naming the tables that refer to a key gets past that check, to the table's own trigger.
    const withReferences =
      'truncate signature_key, grt_signature_event, grt_signature_supersession, prv_signature_detail, ' +
      'signature_revocation_request, signature_revocation, grt_signature_revocation_request, ' +
      'grt_signature_revocation, ' +
      'signature_event, signature_supersession, prv_wsh_signature_detail';
    await expect(postgres.adminPool.query(withReferences)).rejects.toMatchObject({
      constraint: 'signature_key_no_delete',
    });
    await expect(
      postgres.adminPool.query(
        `set session_replication_role = replica; ${withReferences}; reset session_replication_role`,
      ),
    ).rejects.toMatchObject({ constraint: 'signature_key_no_delete' });
    expect(await statuses()).toEqual(['active']);
  });

  it('every write of the application role but the life cycle of a key', async () => {
    const { rows: granted } = await postgres.adminPool.query<{ grant: string }>(
      `select privilege_type as grant from information_schema.role_table_grants
         where grantee = 'pm_app' and table_name = 'signature_key'
       union all
       select 'UPDATE (' || column_name || ')' from information_schema.column_privileges
         where grantee = 'pm_app' and table_name = 'signature_key' and privilege_type = 'UPDATE'
       order by 1`,
    );
    expect(granted.map((row) => row.grant)).toEqual([
      'INSERT',
      'SELECT',
      'UPDATE (compromised_at)',
      'UPDATE (retired_at)',
      'UPDATE (status)',
    ]);
  });

  it('a delete by the application role', async () => {
    await keys().ensureActive(TENANT);
    await expect(
      database.withTenant(TENANT, (tx) => tx.execute(sql`delete from signature_key`)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
