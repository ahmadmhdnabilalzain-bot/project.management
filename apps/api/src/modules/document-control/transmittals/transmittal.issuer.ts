import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Clock } from '../../../platform/events/clock.js';
import {
  transmittalItems,
  transmittalRecipients,
  transmittals,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  GrantActor,
  RecordGrantService,
} from '../../../platform/grants/record-grant.service.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { seriesOf } from '../document-control.numbering.js';
import { autoKeyOf, PURPOSE_OF, type HandOffTrigger } from './domain/hand-off.js';
import { TRANSMITTAL_RECORD_TYPE } from './transmittal.schema.js';

export interface TransmittalItem {
  readonly recordType: string;
  readonly recordId: string;
  readonly documentVersionId: string;
  readonly revisionRef: string | null;
  readonly fileSha256: string;
}

export interface TransmittalRecipient {
  readonly participantId: string;
  readonly orgId: string;
  readonly kind: 'to' | 'cc';
}

/** One document passing from one company to another. The module that hands it over fills this. */
export interface AutomaticHandOff {
  readonly tenantId: string;
  readonly projectId: string;
  readonly trigger: HandOffTrigger;
  readonly fromOrgId: string;
  readonly toOrgId: string;
  readonly subject:
    { readonly submittalRevisionId: string } | { readonly drawingRevisionId: string };
  /** The engine's cycle, 0 when there is none. */
  readonly cycle: number;
  /** The opened step, `end` for a return, `0` for a publication (`autoKeyOf`). */
  readonly stepRef: string;
  readonly workflowStepId?: string;
  /** Exactly the versions sent, and only those the recipient may view. */
  readonly items: readonly TransmittalItem[];
  readonly recipients: readonly TransmittalRecipient[];
}

export interface IssuedTransmittal {
  readonly id: string;
  /** False when this hand-off already had its transmittal. */
  readonly created: boolean;
}

export interface TransmittalIssuerDependencies {
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Pick<Clock, 'now'>;
}

/**
 * Writes the transmittal of a hand-off, in the hand-off's own transaction and as the sending
 * company: a hand-off it cannot record does not happen (design 02 §2.8, "fail closed").
 */
export class TransmittalIssuer {
  constructor(private readonly deps: TransmittalIssuerDependencies) {}

  async issueAutomatic(
    tx: TenantTransaction,
    actor: GrantActor | 'system',
    handOff: AutomaticHandOff,
  ): Promise<IssuedTransmittal> {
    assertComplete(handOff);
    const autoKey = autoKeyOf({
      trigger: handOff.trigger,
      subjectId: subjectIdOf(handOff.subject),
      cycle: handOff.cycle,
      stepRef: handOff.stepRef,
      recipientOrgId: handOff.toOrgId,
    });
    // The submittal's row lock puts hand-offs of one record in a line; the unique key is the
    // last word if two ever race.
    const [existing] = await tx
      .select({ id: transmittals.id })
      .from(transmittals)
      .where(eq(transmittals.autoKey, autoKey));
    if (existing !== undefined) return { id: existing.id, created: false };

    const id = await this.insert(tx, actor, handOff, autoKey);
    return { id, created: true };
  }

  private async insert(
    tx: TenantTransaction,
    actor: GrantActor | 'system',
    handOff: AutomaticHandOff,
    autoKey: string,
  ): Promise<string> {
    const { numbering, grants, audit, clock } = this.deps;
    const { tenantId, projectId, fromOrgId, toOrgId, subject } = handOff;
    const now = clock.now();
    const userId = actor === 'system' ? null : actor.userId;
    const { formatted: ref } = await numbering.allocateNumber(tx, {
      projectId,
      series: seriesOf(TRANSMITTAL_RECORD_TYPE),
    });
    const id = crypto.randomUUID();
    await tx.insert(transmittals).values({
      id,
      tenantId,
      projectId,
      ownerOrgId: fromOrgId,
      ref,
      purpose: PURPOSE_OF[handOff.trigger],
      state: 'issued',
      origin: 'automatic',
      trigger: handOff.trigger,
      recipientOrgId: toOrgId,
      workflowStepId: handOff.workflowStepId ?? null,
      ...subject,
      autoKey,
      issuedAt: now,
      issuedBy: userId,
      createdBy: userId,
    });
    for (const [orgId, grantRole] of [
      [fromOrgId, 'originator'],
      [toOrgId, 'addressee'],
    ] as const) {
      await grants.grant(tx, actor, {
        recordType: TRANSMITTAL_RECORD_TYPE,
        recordId: id,
        orgId,
        grantRole,
      });
    }
    const part = { tenantId, projectId, transmittalId: id };
    await tx.insert(transmittalItems).values(handOff.items.map((item) => ({ ...item, ...part })));
    await tx.insert(transmittalRecipients).values(
      handOff.recipients.map((recipient) => ({
        ...recipient,
        ...part,
        sentAt: now,
        deliveredAt: now,
      })),
    );
    await audit.record(tx, {
      ...(actor === 'system'
        ? { actorType: 'system' as const }
        : { actorType: 'user' as const, actorId: actor.userId }),
      action: 'transmittal.issued_automatic',
      recordType: TRANSMITTAL_RECORD_TYPE,
      recordId: id,
      after: { ref, trigger: handOff.trigger, toOrgId, items: handOff.items.length },
    });
    return id;
  }
}

const subjectIdOf = (subject: AutomaticHandOff['subject']): string =>
  'submittalRevisionId' in subject ? subject.submittalRevisionId : subject.drawingRevisionId;

/** A hand-off with nothing in it, or for nobody, is a fault of the caller. */
function assertComplete({ items, recipients, toOrgId }: AutomaticHandOff): void {
  if (items.length === 0) throw new Error('A transmittal with no item.');
  if (recipients.length === 0) throw new Error('A transmittal with no recipient.');
  if (recipients.some((recipient) => recipient.orgId !== toOrgId)) {
    throw new Error('A transmittal recipient outside the company it is addressed to.');
  }
}
