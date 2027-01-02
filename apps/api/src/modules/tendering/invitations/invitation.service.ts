import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { bidderInvalid, tenderNotFound } from '../tendering.errors.js';
import type { TenderCaller } from '../tendering.model.js';
import type { TenderService } from '../tendering.service.js';
import type { Invitation } from './invitation.model.js';
import type { InvitationRepository } from './invitation.repository.js';

export interface InvitationServiceDependencies {
  readonly tenders: TenderService;
  readonly repository: InvitationRepository;
  readonly audit: AuditWriter;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/**
 * Who a draft tender will be sent to (design 4.4). The audit trail keeps ids only, and no log line
 * names a company: who is bidding is not for operators to read.
 */
export class InvitationService {
  constructor(private readonly deps: InvitationServiceDependencies) {}

  async list(tx: TenantTransaction, caller: TenderCaller, tenderId: string) {
    await this.deps.tenders.requireReadable(tx, caller, tenderId, 'tender_invitation:view');
    return this.deps.repository.list(tx, tenderId);
  }

  /** Also asked before a stored answer is replayed. */
  async assertMayInvite(tx: TenantTransaction, caller: TenderCaller, tenderId: string) {
    await this.deps.tenders.requireEditable(tx, caller, tenderId, 'tender_invitation:create');
  }

  async invite(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    bidderOrgId: string,
  ): Promise<Invitation> {
    await this.assertMayInvite(tx, caller, tenderId);
    const { repository } = this.deps;
    const { principal, projectId } = caller;
    await this.deps.tenders.touchDraft(tx, caller, tenderId);
    const id = (await repository.isInvitable(tx, tenderId, bidderOrgId))
      ? await repository.insert(tx, {
          tenantId: principal.tenantId,
          projectId,
          tenderId,
          bidderOrgId,
          invitedBy: principal.userId,
        })
      : undefined;
    if (id === undefined) throw bidderInvalid();
    await this.record(tx, caller, 'tender.invited', id, { tenderId, bidderOrgId });
    const invitation = await repository.find(tx, id);
    if (invitation === undefined) throw new Error('A written invitation could not be read back.');
    return invitation;
  }

  async remove(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    invitationId: string,
  ): Promise<void> {
    await this.deps.tenders.requireEditable(tx, caller, tenderId, 'tender_invitation:edit');
    await this.deps.tenders.touchDraft(tx, caller, tenderId);
    if (!(await this.deps.repository.remove(tx, tenderId, invitationId))) throw tenderNotFound();
    await this.record(tx, caller, 'tender.invitation_removed', invitationId, { tenderId });
  }

  private async record(
    tx: TenantTransaction,
    { principal, projectId }: TenderCaller,
    action: 'tender.invited' | 'tender.invitation_removed',
    invitationId: string,
    ids: { tenderId: string; bidderOrgId?: string },
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: 'tender_invitation',
      recordId: invitationId,
      after: ids,
    });
    this.deps.logger.info(
      { projectId, tenderId: ids.tenderId, action },
      'Tender invitations changed',
    );
  }
}
