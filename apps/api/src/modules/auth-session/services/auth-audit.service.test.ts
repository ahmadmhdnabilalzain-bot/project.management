import { describe, expect, it } from 'vitest';
import { InMemorySessionStore } from '../adapters/in-memory-session-store.js';
import type { AuthAuditEvent } from '../ports/auth-audit.port.js';
import { AuthAuditService, MAX_SUPPRESSED_TALLIES } from './auth-audit.service.js';

let nowMs = Date.UTC(2026, 11, 7, 12, 0, 10);
const build = () => {
  const events: AuthAuditEvent[] = [];
  const store = new InMemorySessionStore(() => nowMs);
  const service = new AuthAuditService({ record: (e) => events.push(e) }, store, () => nowMs);
  return { events, store, service };
};

describe('AuthAuditService', () => {
  it('writes authenticated events every time', async () => {
    const { events, service } = build();
    for (let i = 0; i < 3; i += 1) {
      await service.record({
        name: 'auth.logout',
        tenantId: null,
        userId: null,
        ipHash: 'ip',
        detail: { idp: 'ended' },
      });
    }
    expect(events).toHaveLength(3);
  });

  it('writes an unauthenticated event once per address per minute and counts the repeats', async () => {
    const { events, service } = build();
    for (let i = 0; i < 4; i += 1) {
      await service.record({ name: 'auth.login.failure', ipHash: 'ip-a', detail: { code: 'X' } });
    }
    await service.record({ name: 'auth.login.failure', ipHash: 'ip-b' });
    expect(events.map((e) => e.ipHash)).toEqual(['ip-a', 'ip-b']);

    nowMs += 60_000;
    await service.record({ name: 'auth.login.failure', ipHash: 'ip-a' });
    expect(events.at(-1)).toMatchObject({ ipHash: 'ip-a', repeatCount: 3 });
  });

  it('still writes the event when the store is down', async () => {
    const { events, store, service } = build();
    store.failWith(new Error('down'));
    await service.record({ name: 'auth.rate_limited', ipHash: 'ip' });
    expect(events).toHaveLength(1);
  });

  describe('tenant audit chain', () => {
    const buildWithChain = (fail = false) => {
      const events: AuthAuditEvent[] = [];
      const chained: { tenantId: string; name: string }[] = [];
      const failures: string[] = [];
      const store = new InMemorySessionStore(() => nowMs);
      const service = new AuthAuditService(
        { record: (e) => events.push(e) },
        store,
        () => nowMs,
        {
          record: (tenantId, e) => {
            if (fail) return Promise.reject(new Error('chain down'));
            chained.push({ tenantId, name: e.name });
            return Promise.resolve();
          },
        },
        (_error, e) => failures.push(e.name),
      );
      return { events, chained, failures, service };
    };

    it.each(['auth.login.success', 'auth.logout', 'auth.session.revoked'] as const)(
      'also appends %s to the tenant chain once a tenant is known',
      async (name) => {
        const { events, chained, service } = buildWithChain();
        await service.record({ name, ipHash: 'ip', tenantId: 'tenant-1', userId: 'user-1' });
        expect(events).toHaveLength(1);
        expect(chained).toEqual([{ tenantId: 'tenant-1', name }]);
      },
    );

    it('does not use the chain without a tenant, or for events that are not tenant records', async () => {
      const { chained, service } = buildWithChain();
      await service.record({ name: 'auth.logout', ipHash: 'ip', tenantId: null, userId: null });
      await service.record({ name: 'auth.sessions.listed', ipHash: 'ip', tenantId: 't' });
      await service.record({ name: 'auth.login.failure', ipHash: 'ip2', tenantId: 't' });
      expect(chained).toEqual([]);
    });

    it('reports a chain failure and still writes the log record', async () => {
      const { events, failures, service } = buildWithChain(true);
      await service.record({ name: 'auth.logout', ipHash: 'ip', tenantId: 't', userId: null });
      expect(events).toHaveLength(1);
      expect(failures).toEqual(['auth.logout']);
    });
  });

  it('keeps the suppressed counts bounded, dropping the oldest first', async () => {
    const { events, service } = build();
    for (let i = 0; i <= MAX_SUPPRESSED_TALLIES; i += 1) {
      const event = { name: 'auth.login.failure', ipHash: `ip-${String(i)}` } as const;
      await service.record(event);
      await service.record(event);
    }
    nowMs += 60_000;

    await service.record({ name: 'auth.login.failure', ipHash: 'ip-0' });
    expect(events.at(-1)).not.toHaveProperty('repeatCount');
    await service.record({
      name: 'auth.login.failure',
      ipHash: `ip-${String(MAX_SUPPRESSED_TALLIES)}`,
    });
    expect(events.at(-1)).toMatchObject({ repeatCount: 1 });
  });
});
