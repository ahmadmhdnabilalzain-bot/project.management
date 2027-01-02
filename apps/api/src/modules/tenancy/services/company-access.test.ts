import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type AccessWriters, endMember } from './company-access.js';

describe('ending a membership', () => {
  /**
   * An audit record takes the tenant's audit lock until commit, and ending a seat takes locks of
   * its project (the seat lock, chat conversations). A record written between two seats would take
   * them in the order opposite to everybody else, who lock first and record last.
   */
  it('ends every seat before it writes the first audit record', async () => {
    const done: string[] = [];
    const seats = ['one', 'two'].map((name) => ({
      projectMemberId: `member-${name}`,
      projectId: `project-${name}`,
      participantId: `participant-${name}`,
    }));
    const writers = {
      people: {
        roles: () => Promise.resolve([]),
        seatsOf: () => Promise.resolve(seats),
        endSeat: (_tx: unknown, id: string) => Promise.resolve(done.push(`end ${id}`)),
        endMembership: () => Promise.resolve(),
        isMemberElsewhere: () => Promise.resolve(true),
      },
      users: {},
      staffRoles: { removeOfMembership: () => Promise.resolve() },
      audit: {
        record: (_tx: unknown, entry: { action: string }) =>
          Promise.resolve(done.push(entry.action)),
      },
      logger: { info: vi.fn() },
    } as unknown as AccessWriters;

    await endMember(
      writers,
      undefined as unknown as TenantTransaction,
      {
        tenantId: 'tenant',
        userId: 'actor',
        orgId: 'host',
        isHostAdmin: true,
        isHostCompany: true,
      },
      { companyId: 'company', membershipId: 'membership', userId: 'user' },
    );

    expect(done).toEqual([
      'end member-one',
      'end member-two',
      'project_member.ended',
      'project_member.ended',
      'membership.removed',
    ]);
  });
});
