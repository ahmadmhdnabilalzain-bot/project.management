/**
 * A drawing published for construction is passed on by a transmittal (design 02 §2.8): to the
 * companies on the publisher's distribution lists for its discipline, else to the main contractor.
 * Publishing is what releases the drawing, so nothing here can refuse it.
 */
import { and, arrayContains, eq, isNull, ne, or, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  distributionListMembers,
  distributionLists,
  participants,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { GrantActor } from '../../../platform/grants/record-grant.service.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import type { TransmittalIssuer } from './transmittal.issuer.js';

/**
 * The suitability code that means "issued for construction". The design takes it from a project's
 * suitability list, which does not exist yet.
 */
export const CONSTRUCTION_STATUS_CODE = 'IFC';

export interface PublishedDrawing {
  readonly tenantId: string;
  readonly projectId: string;
  /** The publisher. */
  readonly orgId: string;
  readonly revisionId: string;
  readonly revisionCode: string;
  readonly statusCode: string | null;
  readonly disciplineCode: string | null;
  readonly sheet: { readonly attachmentId: string | null; readonly sha256: string | null };
}

interface Addressee {
  readonly participantId: string;
  readonly orgId: string;
}

export class ConstructionIssue {
  constructor(
    private readonly issuer: Pick<TransmittalIssuer, 'issueAutomatic'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
  ) {}

  async published(
    tx: TenantTransaction,
    actor: GrantActor,
    drawing: PublishedDrawing,
  ): Promise<void> {
    const { attachmentId, sha256 } = drawing.sheet;
    if (drawing.statusCode !== CONSTRUCTION_STATUS_CODE) return;
    if (attachmentId === null || sha256 === null) {
      throw new Error(`Published revision ${drawing.revisionId} has no sheet.`);
    }
    const listed = await onTheLists(tx, drawing);
    const addressees = listed.length > 0 ? listed : await mainContractors(tx, drawing);
    for (const { participantId, orgId } of addressees) {
      await this.issuer.issueAutomatic(tx, actor, {
        tenantId: drawing.tenantId,
        projectId: drawing.projectId,
        trigger: 'issue_for_construction',
        fromOrgId: drawing.orgId,
        toOrgId: orgId,
        subject: { drawingRevisionId: drawing.revisionId },
        cycle: 0,
        stepRef: '0',
        items: [
          {
            recordType: DRAWING_REVISION_RECORD_TYPE,
            recordId: drawing.revisionId,
            documentVersionId: attachmentId,
            revisionRef: drawing.revisionCode,
            fileSha256: sha256,
          },
        ],
        recipients: [{ participantId, orgId, kind: 'to' }],
      });
    }
    // Nobody to send to is not an error, and must not go unseen.
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: 'drawing_revision.issued_for_construction',
      recordType: DRAWING_REVISION_RECORD_TYPE,
      recordId: drawing.revisionId,
      after: { toOrgIds: addressees.map((addressee) => addressee.orgId) },
    });
  }
}

/** Another company of the project, present and able to sign in. */
const present = ({ projectId, orgId }: PublishedDrawing) =>
  and(
    eq(participants.projectId, projectId),
    ne(participants.organisationId, orgId),
    eq(participants.status, 'active'),
    eq(participants.accessMode, 'user'),
    isNull(participants.deletedAt),
  );

const addresseeColumns = { participantId: participants.id, orgId: participants.organisationId };

function onTheLists(tx: TenantTransaction, drawing: PublishedDrawing): Promise<Addressee[]> {
  const { disciplineCode } = drawing;
  const anyOf = sql`cardinality(${distributionLists.disciplines}) = 0`;
  return tx
    .selectDistinct(addresseeColumns)
    .from(distributionListMembers)
    .innerJoin(distributionLists, eq(distributionLists.id, distributionListMembers.listId))
    .innerJoin(participants, eq(participants.id, distributionListMembers.participantId))
    .where(
      and(
        present(drawing),
        isNull(distributionLists.retiredAt),
        or(
          sql`cardinality(${distributionLists.docTypes}) = 0`,
          arrayContains(distributionLists.docTypes, [DRAWING_REVISION_RECORD_TYPE]),
        ),
        disciplineCode === null
          ? anyOf
          : or(anyOf, arrayContains(distributionLists.disciplines, [disciplineCode])),
      ),
    )
    .orderBy(participants.id);
}

function mainContractors(tx: TenantTransaction, drawing: PublishedDrawing): Promise<Addressee[]> {
  return tx
    .select(addresseeColumns)
    .from(participants)
    .where(and(present(drawing), eq(participants.partyType, 'main_contractor')))
    .orderBy(participants.id);
}
