/**
 * The sheet of a transmittal (ADR-0017): asked for in the transaction that issues it, as the
 * sending company, with a snapshot of what every holder of the transmittal may read.
 */
import { type TransmittalDataV2, transmittalV2 } from '@pm/doc-templates';
import { ROLE_GRANTS, ROLE_IDS } from '@pm/policy';
import { eq, inArray } from 'drizzle-orm';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import {
  drawingRevisions,
  drawings,
  organisations,
  projects,
  submittalRevisions,
  submittals,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requestDocumentRender } from '../../../platform/documents/jobs/request-document-render.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { ParticipationRepository } from '../../auth-session/repositories/participation.repository.js';
import { sheetLine } from '../submittals/domain/review-sheet-text.js';
import type { TransmittalPurpose } from './domain/hand-off.js';
import type { DocumentName, TransmittalItem, TransmittalRecipient } from './transmittal.issuer.js';
import { TRANSMITTAL_RECORD_TYPE } from './transmittal.schema.js';

/** Projects hold no document language yet, as for the review sheet. */
const LOCALE = 'en';

const SUBJECTS: Readonly<Record<TransmittalPurpose, string>> = {
  for_information: 'For information',
  for_approval: 'For approval',
  for_construction: 'For construction',
  for_record: 'For record',
};

export interface IssuedForSheet {
  readonly transmittalId: string;
  readonly ref: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly fromOrgId: string;
  readonly userId: string;
  readonly purpose: TransmittalPurpose;
  readonly issuedAt: Date;
  readonly responseRequiredBy?: string | undefined;
  readonly items: readonly TransmittalItem[];
  readonly recipients: readonly TransmittalRecipient[];
  readonly names?: ReadonlyMap<string, DocumentName> | undefined;
}

export interface TransmittalSheetRequests {
  request(tx: TenantTransaction, issued: IssuedForSheet): Promise<void>;
}

export class TransmittalSheets implements TransmittalSheetRequests {
  constructor(
    private readonly outbox: Outbox,
    private readonly people: Pick<
      ParticipationRepository,
      'findSeat'
    > = new ParticipationRepository(),
  ) {}

  async request(tx: TenantTransaction, issued: IssuedForSheet): Promise<void> {
    await requestDocumentRender(tx, this.outbox, {
      projectId: issued.projectId,
      recordType: TRANSMITTAL_RECORD_TYPE,
      recordId: issued.transmittalId,
      template: transmittalV2,
      causeId: issued.transmittalId,
      causeStepId: issued.transmittalId,
      orgId: issued.fromOrgId,
      userId: issued.userId,
      locale: LOCALE,
      ...(await this.contentOf(tx, issued)),
    });
  }

  private async contentOf(tx: TenantTransaction, issued: IssuedForSheet) {
    const [project] = await tx
      .select({ name: projects.name, code: projects.code })
      .from(projects)
      .where(eq(projects.id, issued.projectId));
    const names = await companyNames(tx, [
      issued.fromOrgId,
      ...issued.recipients.map((recipient) => recipient.orgId),
    ]);
    const nameOf = (orgId: string) => names.get(orgId) ?? orgId;
    const addressed = issued.recipients.filter((recipient) => recipient.kind === 'to');
    const [first, ...further] = addressed.length > 0 ? addressed : issued.recipients;
    if (project?.code === undefined || project.code === null || first === undefined) {
      throw new Error(`Transmittal ${issued.transmittalId} has no project code or recipient.`);
    }
    const registered = await documentNames(tx, issued.items);
    const documents = new Map([
      ...registered,
      ...[...(issued.names ?? [])].map(
        ([id, name]) => [id, printed(name.number, name.title)] as const,
      ),
    ]);
    const items = issued.items.map((item) => {
      const document = documents.get(item.recordId);
      return {
        documentNumber: document?.ref ?? issued.ref,
        title: document?.title ?? issued.ref,
        revision: sheetLine(item.revisionRef, 12) ?? '-',
        copies: 1,
      };
    });
    const from = nameOf(issued.fromOrgId);
    const data: TransmittalDataV2 = {
      transmittalNumber: issued.ref,
      issueDate: dubaiDateOf(issued.issuedAt),
      ...(issued.responseRequiredBy === undefined
        ? {}
        : { responseRequiredBy: issued.responseRequiredBy }),
      project: { name: sheetLine(project.name, 160) ?? project.code, code: project.code },
      from: { organisation: from },
      to: { organisation: nameOf(first.orgId) },
      alsoTo: further.map((recipient) => nameOf(recipient.orgId)),
      copyTo: issued.recipients
        .filter((recipient) => recipient.kind === 'cc' && recipient !== first)
        .map((recipient) => nameOf(recipient.orgId)),
      subject: sheetLine(`${SUBJECTS[issued.purpose]}: ${items[0]?.title ?? ''}`, 200) ?? from,
      method: 'platform',
      purposes: [issued.purpose],
      items,
      issuedBy: await this.issuer(tx, issued),
    };
    return { data, theme: { organisation: from } };
  }

  private async issuer(tx: TenantTransaction, issued: IssuedForSheet) {
    const [user] = await tx
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, issued.userId));
    const seat = await this.people.findSeat(tx, issued.tenantId, issued.userId, issued.projectId);
    const position = roleName(seat?.roles.map((role) => role.roleKey) ?? []);
    return { name: sheetLine(user?.name, 120) ?? position, position };
  }
}

/** The role the sender's seat holds, as the sheet prints it; a dash when the seat is gone. */
function roleName(held: readonly string[]): string {
  const role = ROLE_IDS.find((id) => held.includes(id));
  return role === undefined ? '—' : ROLE_GRANTS[role].name;
}

async function companyNames(tx: TenantTransaction, ids: readonly string[]) {
  const rows = await tx
    .select({ id: organisations.id, name: organisations.legalNameEn })
    .from(organisations)
    .where(inArray(organisations.id, [...ids]));
  return new Map(rows.flatMap(({ id, name }) => [[id, sheetLine(name, 160) ?? id]]));
}

/** The number and title each listed record goes by. */
async function documentNames(tx: TenantTransaction, items: readonly TransmittalItem[]) {
  const ids = items.map((item) => item.recordId);
  const ofSubmittals = await tx
    .select({
      id: submittalRevisions.id,
      ref: submittals.ref,
      titleEn: submittalRevisions.titleEn,
      titleAr: submittalRevisions.titleAr,
    })
    .from(submittalRevisions)
    .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
    .where(inArray(submittalRevisions.id, ids));
  const ofDrawings = await tx
    .select({
      id: drawingRevisions.id,
      ref: drawings.ref,
      titleEn: drawings.titleEn,
      titleAr: drawings.titleAr,
    })
    .from(drawingRevisions)
    .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
    .where(inArray(drawingRevisions.id, ids));
  return new Map(
    [...ofSubmittals, ...ofDrawings].map(({ id, ref, titleEn, titleAr }) => [
      id,
      printed(ref, titleEn, titleAr),
    ]),
  );
}

/** A number and title as the sheet can print them. */
const printed = (ref: string | null, title: string | null, otherwise?: string | null) => ({
  ref: sheetLine(ref, 60),
  title: sheetLine(title, 240) ?? sheetLine(otherwise, 240),
});
