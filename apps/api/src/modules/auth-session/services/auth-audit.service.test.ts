import { describe, expect, it } from 'vitest';
import { InMemorySessionStore } from '../adapters/in-memory-session-store.js';
import type { AuthAuditEvent } from '../ports/auth-audit.port.js';
import { AuthAuditService } from './auth-audit.service.js';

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
      await service.record({ name: 'auth.logout', ipHash: 'ip', detail: { idp: 'ended' } });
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
});
