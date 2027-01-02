import type { TransmittalSheetRequests } from './transmittal-sheet.js';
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
import {
  autoKeyOf,
  PURPOSE_OF,
  type HandOffTrigger,
  type TransmittalPurpose,
} from './domain/hand-off.js';
import { recipientStanding } from './recipient-standing.js';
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

/** One a person sends: no hand-off behind it, and any number of companies. */
export interface SendByHand {
  readonly tenantId: string;
  readonly projectId: string;
  readonly origin: 'manual' | 'from_list';
  readonly fromOrgId: string;
  readonly purpose: TransmittalPurpose;
  readonly responseRequiredBy?: string | undefined;
  readonly correctsTransmittalId?: string | undefined;
  readonly items: readonly TransmittalItem[];
  readonly recipients: readonly TransmittalRecipient[];
}

interface Written extends Omit<SendByHand, 'origin'> {
  /** What the row holds beyond the columns every transmittal has. */
  readonly columns: Partial<typeof transmittals.$inferInsert> & {
    readonly origin: 'automatic' | 'manual' | 'from_list';
  };
  readonly action: 'transmittal.issued_automatic' | 'transmittal.issued';
  /** Addressed companies whose copy waits: no grant and no `sent_at` until they are active. */
  readonly held?: readonly string[];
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
  readonly sheets: TransmittalSheetRequests;
}

/**
 * Writes the transmittal of a hand-off, in the hand-off's own transaction and as the sending
 * company: a hand-off it cannot record does not happen (design 02 §2.8, "fail closed"). The
 * standing of the company addressed is no such reason: see `recipientStanding`.
 */
export class TransmittalIssuer {
  constructor(private readonly deps: TransmittalIssuerDependencies) {}

  async issueAutomatic(
    tx: TenantTransaction,
    actor: GrantActor | 'system',
    handOff: AutomaticHandOff,
  ): Promise<IssuedTransmittal | null> {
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

    const { tenantId, projectId, trigger, toOrgId, subject, items, recipients } = handOff;
    const standing = await recipientStanding(tx, projectId, toOrgId);
    if (standing === 'none') return null;
    const id = await this.insert(tx, actor, {
      tenantId,
      projectId,
      fromOrgId: handOff.fromOrgId,
      purpose: PURPOSE_OF[trigger],
      items,
      recipients,
      action: 'transmittal.issued_automatic',
      held: standing === 'hold' ? [toOrgId] : [],
      columns: {
        origin: 'automatic',
        trigger,
        recipientOrgId: toOrgId,
        workflowStepId: handOff.workflowStepId ?? null,
        ...subject,
        autoKey,
      },
    });
    return { id, created: true };
  }

  /** One a person sends. Whether they may send these items to these companies is checked first. */
  issueByHand(tx: TenantTransaction, actor: GrantActor, send: SendByHand): Promise<string> {
    const { origin, ...rest } = send;
    return this.insert(tx, actor, {
      ...rest,
      action: 'transmittal.issued',
      columns: {
        origin,
        correctsTransmittalId: send.correctsTransmittalId ?? null,
        responseRequiredBy: send.responseRequiredBy ?? null,
      },
    });
  }

  private async insert(
    tx: TenantTransaction,
    actor: GrantActor | 'system',
    written: Written,
  ): Promise<string> {
    const { numbering, grants, audit, clock, sheets } = this.deps;
    const { tenantId, projectId, fromOrgId, columns, items, recipients, held = [] } = written;
    const now = clock.now();
    const userId = actor === 'system' ? null : actor.userId;
    const { formatted: ref } = await numbering.allocateNumber(tx, {
      projectId,
      series: seriesOf(TRANSMITTAL_RECORD_TYPE),
    });
    const id = crypto.randomUUID();
    await tx.insert(transmittals).values({
      ...columns,
      id,
      tenantId,
      projectId,
      ownerOrgId: fromOrgId,
      ref,
      purpose: written.purpose,
      state: 'issued',
      issuedAt: now,
      issuedBy: userId,
      createdBy: userId,
    });
    const addressed = [...new Set(recipients.map((recipient) => recipient.orgId))];
    for (const [orgId, grantRole] of [
      [fromOrgId, 'originator'] as const,
      ...addressed
        .filter((orgId) => !held.includes(orgId))
        .map((orgId) => [orgId, 'addressee'] as const),
    ]) {
      await grants.grant(tx, actor, {
        recordType: TRANSMITTAL_RECORD_TYPE,
        recordId: id,
        orgId,
        grantRole,
      });
    }
    const part = { tenantId, projectId, transmittalId: id };
    await tx.insert(transmittalItems).values(items.map((item) => ({ ...item, ...part })));
    await tx.insert(transmittalRecipients).values(
      recipients.map((recipient) => ({
        ...recipient,
        ...part,
        sentAt: held.includes(recipient.orgId) ? null : now,
        deliveredAt: held.includes(recipient.orgId) ? null : now,
      })),
    );
    // A sheet names who issued it: one the system issues alone has none.
    if (actor !== 'system') {
      await sheets.request(tx, {
        transmittalId: id,
        ref,
        tenantId,
        projectId,
        fromOrgId,
        userId: actor.userId,
        purpose: written.purpose,
        issuedAt: now,
        responseRequiredBy: written.responseRequiredBy,
        items,
        recipients,
      });
    }
    await audit.record(tx, {
      ...(actor === 'system'
        ? { actorType: 'system' as const }
        : { actorType: 'user' as const, actorId: actor.userId }),
      action: written.action,
      recordType: TRANSMITTAL_RECORD_TYPE,
      recordId: id,
      after: {
        ref,
        origin: columns.origin,
        trigger: columns.trigger ?? null,
        toOrgIds: addressed,
        heldOrgIds: held,
        items: items.length,
      },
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
