import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import type { InvitationRefusalReason } from '../../../platform/auth/invitation.js';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { InvitationRefusedError } from '../domain/tenancy.errors.js';
import { createInvitationRefusalRecorder } from './invitation-refusal-metric.js';

const RECORD_TYPE = 'user_invitation';

/** An invitation the database holds: its refusals go to that tenant's audit trail. */
export interface KnownInvitation {
  readonly tenantId: string;
  readonly invitationId: string;
}

/**
 * What is kept about invitations: the audit trail of the tenant, the refusal metric and the log.
 * None of them ever holds a token or an address.
 */
@Injectable()
export class InvitationJournal {
  private readonly countRefusal = createInvitationRefusalRecorder();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(InvitationJournal.name) private readonly logger: PinoLogger,
  ) {}

  /** In the transaction that issues. `actorUserId` is null for an operator or the platform. */
  async issued(
    tx: TenantTransaction,
    fields: {
      readonly invitationId: string;
      readonly actorUserId: string | null;
      readonly userId: string;
      readonly organisationId: string;
    },
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: fields.actorUserId === null ? 'system' : 'user',
      actorId: fields.actorUserId,
      action: 'invitation.issued',
      recordType: RECORD_TYPE,
      recordId: fields.invitationId,
      after: { userId: fields.userId, organisationId: fields.organisationId },
    });
  }

  /** In the transaction that accepts: one entry names the invitation, one the identity. */
  async accepted(
    tx: TenantTransaction,
    fields: {
      readonly invitationId: string;
      readonly userId: string;
      readonly identityId: string;
    },
  ): Promise<void> {
    const actor = { actorType: 'user', actorId: fields.userId } as const;
    await this.audit.record(tx, {
      ...actor,
      action: 'invitation.accepted',
      recordType: RECORD_TYPE,
      recordId: fields.invitationId,
      after: { identityId: fields.identityId },
    });
    await this.audit.record(tx, {
      ...actor,
      action: 'identity.linked',
      recordType: 'identity',
      recordId: fields.identityId,
      after: { invitationId: fields.invitationId },
    });
  }

  /**
   * Records a refusal and returns the one error every refusal answers with. A known invitation is
   * audited, in a transaction of its own because the refused one is rolled back; an unknown token
   * reaches only the metric and the log.
   */
  async refuse(
    known: KnownInvitation | null,
    reason: InvitationRefusalReason,
    cause?: unknown,
  ): Promise<InvitationRefusedError> {
    const error = this.refuseUnknown(known?.tenantId ?? null, reason, cause);
    if (known !== null) {
      await this.database.withTenant(known.tenantId, (tx) =>
        this.audit.record(tx, {
          actorType: 'system',
          action: `invitation.refused.${reason}`,
          recordType: RECORD_TYPE,
          recordId: known.invitationId,
        }),
      );
    }
    return error;
  }

  /** For a token that names no invitation: the metric and the log, and nothing in a database. */
  refuseUnknown(
    tenantId: string | null,
    reason: InvitationRefusalReason,
    cause?: unknown,
  ): InvitationRefusedError {
    this.countRefusal(reason);
    this.logger.warn(
      { tenantId, reason, ...(cause === undefined ? {} : { err: cause }) },
      'Invitation refused',
    );
    return new InvitationRefusedError(reason);
  }
}
