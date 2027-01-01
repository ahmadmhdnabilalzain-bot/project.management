import { randomUUID } from 'node:crypto';
import { asc } from 'drizzle-orm';
import { verifyChain } from '../src/platform/audit/chain-verifier.js';
import {
  AUDIT_GENESIS_HASH,
  computeEventHash,
  type AuditChainFields,
} from '../src/platform/audit/audit-hash.js';
import { auditEvents } from '../src/platform/database/schema/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  startAuditHarness,
  failureMessage,
  userEvent,
  type AuditHarness,
} from './support/audit-harness.js';
import type { AuditWriter } from '../src/platform/audit/audit-writer.js';
import type { Database } from '../src/platform/database/database.js';

const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TENANT_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TENANT_D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const TENANT_E = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const TENANT_F = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const TENANT_G = '99999999-9999-4999-8999-999999999999';
const TENANT_H = '77777777-7777-4777-8777-777777777777';
const CONCURRENT_WRITERS = 50;

let harness: AuditHarness;
let database: Database;
let writer: AuditWriter;

beforeAll(async () => {
  harness = await startAuditHarness();
  ({ database, writer } = harness);
});

afterAll(async () => {
  await harness.stop();
});

const appendEvents = (tenantId: string, count: number) => harness.appendEvents(tenantId, count);
const verify = (tenantId: string, fromSeq?: number) => harness.verify(tenantId, fromSeq);

describe('audit chain', () => {
  it('starts at seq 1 with the genesis prev_hash and links each event to the previous hash', async () => {
    await appendEvents(TENANT_B, 3);

    const rows = await database.withTenant(TENANT_B, (tx) =>
      tx.select().from(auditEvents).orderBy(asc(auditEvents.seq)),
    );

    expect(rows.map((row) => row.seq)).toEqual([1, 2, 3]);
    expect(rows[0]?.prevHash).toBe(AUDIT_GENESIS_HASH);
    expect(rows[1]?.prevHash).toBe(rows[0]?.hash);
    expect(rows[2]?.prevHash).toBe(rows[1]?.hash);
    expect(await verify(TENANT_B)).toEqual({ ok: true, headSeq: 3, headHash: rows[2]?.hash });
  });

  it('verifies an intact chain when the operator types the tenant id in uppercase', async () => {
    await appendEvents(TENANT_B, 1);
    const upper = TENANT_B.toUpperCase();

    const result = await database.withTenant(TENANT_B, (tx) => verifyChain(tx, upper));

    expect(result).toMatchObject({ ok: true });
  });

  it('appends many events at once, in the order given, and the chain verifies', async () => {
    await appendEvents(TENANT_H, 2);
    // More than one statement's worth, so that the chain crosses from one to the next.
    const events = Array.from({ length: 1_200 }, () => userEvent());

    await database.withTenant(TENANT_H, (tx) => writer.recordMany(tx, events));
    await appendEvents(TENANT_H, 1);

    const rows = await database.withTenant(TENANT_H, (tx) =>
      tx.select().from(auditEvents).orderBy(asc(auditEvents.seq)),
    );
    expect(rows.slice(2, -1).map((row) => row.recordId)).toEqual(events.map((e) => e.recordId));
    expect(await verify(TENANT_H)).toMatchObject({ ok: true, headSeq: 1_203 });
  });

  it('verifies across page boundaries with a small page size', async () => {
    await appendEvents(TENANT_G, 7);

    const result = await database.withTenant(TENANT_G, (tx) =>
      verifyChain(tx, TENANT_G, { pageSize: 3 }),
    );

    expect(result).toMatchObject({ ok: true, headSeq: 7 });
  });

  it('keeps one linear chain and a gapless seq under 50 concurrent writers', async () => {
    await Promise.all(Array.from({ length: CONCURRENT_WRITERS }, () => appendEvents(TENANT_C, 1)));

    const rows = await database.withTenant(TENANT_C, (tx) =>
      tx.select({ seq: auditEvents.seq }).from(auditEvents).orderBy(asc(auditEvents.seq)),
    );

    expect(rows.map((row) => row.seq)).toEqual(
      Array.from({ length: CONCURRENT_WRITERS }, (_unused, index) => index + 1),
    );
    const result = await verify(TENANT_C);
    expect(result).toMatchObject({ ok: true, headSeq: CONCURRENT_WRITERS });
  });

  it('keeps two tenants independent and isolated by row-level security', async () => {
    await appendEvents(TENANT_D, 2);
    await appendEvents(TENANT_E, 4);

    const seenByD = await database.withTenant(TENANT_D, (tx) => tx.select().from(auditEvents));
    const seenByE = await database.withTenant(TENANT_E, (tx) => tx.select().from(auditEvents));
    const withoutTenant = await database.client.select().from(auditEvents);

    expect(seenByD.map((row) => row.tenantId)).toEqual([TENANT_D, TENANT_D]);
    expect(seenByE).toHaveLength(4);
    expect(withoutTenant).toEqual([]);
    expect(await verify(TENANT_D)).toMatchObject({ ok: true, headSeq: 2 });
    expect(await verify(TENANT_E)).toMatchObject({ ok: true, headSeq: 4 });
    // The two chains both start from the genesis hash: neither depends on the other.
    expect(seenByD.find((row) => row.seq === 1)?.prevHash).toBe(AUDIT_GENESIS_HASH);
    expect(seenByE.find((row) => row.seq === 1)?.prevHash).toBe(AUDIT_GENESIS_HASH);
  });

  it('refuses to write into another tenant chain', async () => {
    const attempt = database.withTenant(TENANT_D, (tx) =>
      tx.insert(auditEvents).values({
        id: randomUUID(),
        tenantId: TENANT_E,
        seq: 99,
        prevHash: AUDIT_GENESIS_HASH,
        hash: AUDIT_GENESIS_HASH,
        occurredAt: new Date(),
        actorType: 'system',
        action: 'smuggled.event',
      }),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
  });

  it('leaves no audit row, and consumes no seq, when the business transaction rolls back', async () => {
    const attempt = database.withTenant(TENANT_F, async (tx) => {
      await writer.record(tx, userEvent());
      throw new Error('business rule failed');
    });
    await expect(attempt).rejects.toThrow('business rule failed');

    const afterRollback = await database.withTenant(TENANT_F, (tx) =>
      tx.select().from(auditEvents),
    );
    expect(afterRollback).toEqual([]);
    const next = await database.withTenant(TENANT_F, (tx) => writer.record(tx, userEvent()));
    expect(next.seq).toBe(1);
  });

  it('fails the caller, and so rolls back the business write, when the audit event is invalid', async () => {
    const attempt = database.withTenant(TENANT_F, (tx) =>
      writer.record(tx, { ...userEvent(), action: 'Not A Code' }),
    );

    await expect(attempt).rejects.toThrow(/malformed/);
  });

  it('canonicalises ids and tenant so the chain verifies from the stored rows', async () => {
    const tenantId = randomUUID();
    const upperActor = randomUUID().toUpperCase();
    const upperRecord = randomUUID().toUpperCase();
    // withTenant binds the tenant exactly as passed: an uppercase id must still hash in lowercase form.
    await database.withTenant(tenantId.toUpperCase(), async (tx) => {
      await writer.record(tx, {
        ...userEvent(),
        actorId: upperActor,
        actingForId: randomUUID().toUpperCase(),
        recordId: upperRecord,
      });
      await writer.record(tx, userEvent());
    });

    const rows = await database.withTenant(tenantId, (tx) =>
      tx.select().from(auditEvents).orderBy(asc(auditEvents.seq)),
    );

    expect(rows[0]).toMatchObject({
      tenantId,
      actorId: upperActor.toLowerCase(),
      recordId: upperRecord.toLowerCase(),
      ip: null,
    });
    expect(rows[1]?.ip).toBeNull();
    expect(await verify(tenantId)).toMatchObject({ ok: true, headSeq: 2 });
  });

  // ADR-0018 O6 and T11: the client IP is personal data and never goes in the audit log.
  it('refuses a row with a non-null ip (check audit_event_ip_null), even built by hand', async () => {
    const tenantId = randomUUID();
    const fields: AuditChainFields = {
      id: randomUUID(),
      tenantId,
      seq: 1,
      prevHash: AUDIT_GENESIS_HASH,
      occurredAt: new Date(Math.trunc(Date.now())),
      actorType: 'user',
      actorId: randomUUID(),
      actingForId: null,
      action: 'document.approve',
      recordType: null,
      recordId: null,
      ip: '203.0.113.7',
      deviceId: null,
      appVersion: null,
      beforeHash: null,
      afterHash: null,
    };

    const message = await failureMessage(
      database.withTenant(tenantId, (tx) =>
        tx.insert(auditEvents).values({ ...fields, hash: computeEventHash(fields) }),
      ),
    );

    expect(message).toMatch(/audit_event_ip_null/);
  });

  it('refuses to record without a tenant transaction', async () => {
    const attempt = database.client.transaction((tx) => writer.record(tx, userEvent()));

    await expect(attempt).rejects.toThrow(/withTenant/);
  });
});
