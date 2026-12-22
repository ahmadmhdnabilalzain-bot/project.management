import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { type AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type AuditEventInput, parseAuditEvent } from '../../../platform/audit/audit-event.js';
import type { Database } from '../../../platform/database/database.js';
import { DatabaseTenantAuditChain } from './tenant-audit-chain.js';

async function appended(extra: { eventId?: string; sessionHash?: string }) {
  const record = vi
    .fn<(tx: unknown, input: AuditEventInput) => Promise<void>>()
    .mockResolvedValue();
  const database = {
    withTenant: (_tenant: string, work: (tx: unknown) => Promise<void>) => work({}),
  } as unknown as Database;
  const chain = new DatabaseTenantAuditChain(database, { record } as unknown as AuditWriter);
  await chain.record(randomUUID(), {
    name: 'auth.stepup.success',
    tenantId: randomUUID(),
    userId: null,
    ipHash: 'ip',
    sidHash: 'abcd1234',
    ...extra,
  });
  const [call] = record.mock.calls;
  if (call === undefined) throw new Error('nothing was appended');
  return call[1];
}

describe('the tenant chain entry of an authentication', () => {
  it('can be looked up by the event id, and hashes the whole session hash', async () => {
    const eventId = randomUUID();

    const input = await appended({ eventId, sessionHash: 'f'.repeat(64) });

    expect(input).toMatchObject({
      recordType: 'auth_event',
      recordId: eventId,
      after: { sidHash: 'f'.repeat(64) },
    });
    expect(() => parseAuditEvent(input)).not.toThrow();
  });

  it('names no record for an event without an id', async () => {
    const input = await appended({});

    expect(input.recordType).toBeUndefined();
    expect(input).toMatchObject({ after: { sidHash: 'abcd1234' } });
  });
});
