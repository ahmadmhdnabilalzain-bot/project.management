import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { auditEvents } from '../src/platform/database/schema/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startAuditHarness, type AuditHarness } from './support/audit-harness.js';
import type { Database } from '../src/platform/database/database.js';

const TEMPORARY_SEQ = 100;

let harness: AuditHarness;
let database: Database;

beforeAll(async () => {
  harness = await startAuditHarness();
  ({ database } = harness);
});

afterAll(async () => {
  await harness.stop();
});

const appendEvents = (tenantId: string, count: number) => harness.appendEvents(tenantId, count);
const verify = (tenantId: string, fromSeq?: number) => harness.verify(tenantId, fromSeq);
const tamper = (statements: readonly (readonly [string, unknown[]])[]) =>
  harness.tamper(statements);

describe('tamper detection', () => {
  const tamperTenant = randomUUID();

  it('detects a field changed by a superuser', async () => {
    await appendEvents(tamperTenant, 5);
    expect(await verify(tamperTenant)).toMatchObject({ ok: true, headSeq: 5 });

    await tamper([
      [
        `update audit_event set action = 'document.reject' where tenant_id = $1 and seq = 3`,
        [tamperTenant],
      ],
    ]);

    expect(await verify(tamperTenant)).toEqual({
      ok: false,
      brokenAtSeq: 3,
      reason: 'hash_mismatch',
    });
  });

  it('detects a deleted row as a seq gap, and verifies the intact stretch after it', async () => {
    const tenantId = randomUUID();
    await appendEvents(tenantId, 5);

    await tamper([[`delete from audit_event where tenant_id = $1 and seq = 2`, [tenantId]]]);

    expect(await verify(tenantId)).toEqual({ ok: false, brokenAtSeq: 2, reason: 'seq_gap' });
    // A partial verification starting after the gap still links to its (trusted) predecessor.
    expect(await verify(tenantId, 4)).toMatchObject({ ok: true, headSeq: 5 });
    expect(await verify(tenantId, 3)).toEqual({
      ok: false,
      brokenAtSeq: 2,
      reason: 'missing_predecessor',
    });
  });

  it('detects rows whose contents were swapped', async () => {
    const tenantId = randomUUID();
    await appendEvents(tenantId, 4);
    const rows = await database.withTenant(tenantId, (tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.tenantId, tenantId)),
    );
    const byseq = new Map(rows.map((row) => [row.seq, row.id]));

    // Swap the seq of rows 2 and 3 through a temporary value (the unique index forbids a direct swap).
    const setSeq = (id: string | undefined, seq: number): readonly [string, unknown[]] => [
      `update audit_event set seq = $2 where id = $1`,
      [id, seq],
    ];
    await tamper([
      setSeq(byseq.get(2), TEMPORARY_SEQ),
      setSeq(byseq.get(3), 2),
      setSeq(byseq.get(2), 3),
    ]);

    expect(await verify(tenantId)).toMatchObject({ ok: false, brokenAtSeq: 2 });
  });
});
