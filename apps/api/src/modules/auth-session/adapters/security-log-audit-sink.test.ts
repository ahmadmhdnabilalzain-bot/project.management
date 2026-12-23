import { describe, expect, it } from 'vitest';
import { SecurityLogAuditSink } from './security-log-audit-sink.js';

function build() {
  const lines: { level: string; fields: Record<string, unknown>; message: string }[] = [];
  const sink = new SecurityLogAuditSink({
    info: (fields, message) => lines.push({ level: 'info', fields, message }),
    warn: (fields, message) => lines.push({ level: 'warn', fields, message }),
  });
  return { lines, sink };
}

describe('SecurityLogAuditSink', () => {
  it('sends sign-in failures and rate-limit refusals through securityEvent (security stream)', () => {
    const { lines, sink } = build();
    sink.record({ name: 'auth.login.failure', ipHash: 'h', detail: { code: 'STATE_MISMATCH' } });
    sink.record({ name: 'auth.rate_limited', ipHash: 'h' });

    expect(lines.map((l) => [l.level, l.fields['stream'], l.fields['event']])).toEqual([
      ['warn', 'security', 'auth.sign_in_failed'],
      ['warn', 'security', 'rate_limit.rejected'],
    ]);
    expect(lines[0]?.fields['authEvent']).toBe('auth.login.failure');
  });

  it('writes every other event as a plain audit record', () => {
    const { lines, sink } = build();
    sink.record({
      name: 'auth.logout',
      tenantId: null,
      userId: null,
      ipHash: 'h',
      detail: { idp: 'ended' },
    });
    expect(lines[0]).toMatchObject({ level: 'info', message: 'auth.logout' });
    expect(lines[0]?.fields).toMatchObject({ audit: true, event: 'auth.logout' });
  });

  it('keeps the whole session hash out of the log: it is for the audit chain', () => {
    const { lines, sink } = build();
    const event = { ipHash: 'h', sidHash: 'abcd1234', sessionHash: 'f'.repeat(64) };

    sink.record({ name: 'auth.logout', tenantId: null, userId: null, ...event });
    sink.record({ name: 'auth.login.failure', ...event });

    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.fields).toMatchObject({ sidHash: 'abcd1234' });
      expect(JSON.stringify(line.fields)).not.toContain('f'.repeat(64));
    }
  });
});
