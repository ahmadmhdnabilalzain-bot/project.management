/**
 * The rights an issue asks for. No built-in role of the main contractor holds one without the
 * others, so each is refused here on its own.
 */
import type { Permission } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { HandoverPackageIssueService } from './handover-package-issue.service.js';
import { handoverForbidden } from './handover.errors.js';

const NEEDED: readonly Permission[] = ['closeout:submit', 'transmittal:create', 'transmittal:send'];

const MAIN_CONTRACTOR = {
  participantId: 'q',
  organisationId: 'o',
  partyType: 'main_contractor',
  partyClass: 'contractor',
  accessMode: 'user',
  status: 'active',
};

/** A transaction whose one read, the companies of the project, finds the main contractor. */
const oneContractor = {
  select: () => ({
    from: () => ({
      innerJoin: () => ({ where: () => ({ orderBy: () => Promise.resolve([MAIN_CONTRACTOR]) }) }),
    }),
  }),
} as unknown as TenantTransaction;

const unreached = () => Promise.reject(new Error('Nothing is numbered or sent when refused.'));

/** Issues as a person of the main contractor who holds every right but `missing`. */
function issueWithout(missing: Permission | undefined) {
  const service = new HandoverPackageIssueService({
    access: {
      require: (_tx, _caller, permission) =>
        permission === missing ? Promise.reject(handoverForbidden()) : Promise.resolve(),
    },
    audit: { record: unreached },
    numbering: { allocateNumber: unreached },
    transmittals: { issueForRecord: unreached },
    clock: { now: () => new Date() },
  });
  const caller = {
    principal: { tenantId: 't', userId: 'u', orgId: 'o' },
    projectId: 'p',
    participantId: 'q',
  } as unknown as Parameters<HandoverPackageIssueService['issue']>[1];
  return service.issue(oneContractor, caller, { recipientParticipantIds: ['nobody'] });
}

describe('the rights of an issue of the package', () => {
  it('reaches the choice of recipients with every right', async () => {
    await expect(issueWithout(undefined)).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it.each(NEEDED)('is refused to a person without %s', async (missing) => {
    await expect(issueWithout(missing)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
