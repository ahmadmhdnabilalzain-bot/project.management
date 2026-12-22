import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MeetingDetail } from './meeting-reader.js';
import { MeetingCommands } from './meeting.commands.js';

// An answer too large to store is replayed by reading the meeting again.
const principal = { tenantId: 't', userId: 'u', orgId: 'o' } as unknown as Principal;
const detail = {
  meeting: { id: 'm1', rowVersion: 7, scheduledAt: new Date(0), occurrenceDate: '2026-01-06' },
  series: { titleEn: 'x', titleAr: null },
  agenda: [],
  attendees: [],
} as unknown as MeetingDetail;

describe('MeetingCommands', () => {
  it('reads_the_meeting_again_when_only_a_pointer_was_stored', async () => {
    const execute = vi.fn().mockResolvedValue({
      replayed: true,
      response: { status: 200, headers: {}, body: { readAgain: 'm1' } },
    });
    const get = vi.fn().mockResolvedValue(detail);
    const response = await new MeetingCommands({ execute }, { get }, { info: vi.fn() }).run(
      {
        principal,
        projectId: 'p',
        routeTemplate: '/x',
        pathParams: {},
        headers: { 'idempotency-key': '"aaaaaaaaaaaa"' },
        body: {},
        status: 200,
      },
      () => Promise.reject(new Error('A replay does no work.')),
      (_tx: TenantTransaction) => Promise.resolve(),
    );
    expect(get).toHaveBeenCalledWith(principal, 'p', 'm1');
    expect(response.headers).toEqual({ etag: '"7"', 'idempotent-replayed': 'true' });
    expect(response.body.id).toBe('m1');
  });

  it.each([
    ['once_after_the_commit', false, 1],
    ['never_for_a_replay', true, 0],
  ])('logs_the_change_%s', async (_when, replayed, times) => {
    const info = vi.fn();
    const stored = { status: 201, headers: {}, body: { id: 'm1' } };
    const execute = vi
      .fn()
      .mockImplementation(async (_request: unknown, work: (tx: unknown) => Promise<unknown>) => {
        const response = replayed ? stored : await work({});
        expect(info).not.toHaveBeenCalled();
        return { replayed, response };
      });
    await new MeetingCommands({ execute }, { get: vi.fn() }, { info }).run(
      {
        principal,
        projectId: 'p',
        routeTemplate: '/x',
        pathParams: {},
        headers: { 'idempotency-key': '"aaaaaaaaaaaa"' },
        body: {},
        status: 201,
        committed: 'Meeting series created',
      },
      () => Promise.resolve(detail),
      () => Promise.resolve(),
    );
    expect(info).toHaveBeenCalledTimes(times);
  });
});
