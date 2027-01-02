/**
 * Issuing the package by transmittal (design 4.5): a main contractor sends the accepted files of
 * the items its own company provides to the employer, once they are all closed. What was sent is
 * kept, and a later issue of the same company supersedes it. Another company's is never touched.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  type HandoverPackageIssue,
  type HandoverPackageIssueList,
  type IssueHandoverPackage,
  MAX_PACKAGE_ISSUE_FILES,
  MAX_PACKAGE_ISSUES_LISTED,
} from '@pm/contracts';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type {
  RecordIssueFile,
  RecordTransmittals,
  SentFile,
} from '../../platform/record-issue/record-transmittals.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import { noteHandover } from './handover.audit.js';
import {
  handoverForbidden,
  notARecipient,
  packageNotComplete,
  packageTooLarge,
} from './handover.errors.js';
import { ProjectCompanies } from './handover.parties.js';
import {
  closeoutItem,
  closeoutItemRound,
  closeoutItemRoundFile,
  CLOSEOUT_ITEM_RECORD_TYPE,
  handoverPackageIssue,
  handoverPackageIssueItem,
} from './persistence/schema.js';

export const PACKAGE_ISSUE_RECORD_TYPE = 'handover_package_issue';
export const PACKAGE_ISSUE_SERIES = 'HPK';

export interface HandoverPackageIssueDependencies {
  readonly access: Pick<HandoverAccess, 'require'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly transmittals: Pick<RecordTransmittals, 'issueForRecord'>;
  readonly clock: Clock;
}

/** A file of an accepted round, with the item it belongs to. */
interface PackageFile {
  readonly itemId: string;
  readonly roundNo: number;
  readonly send: RecordIssueFile;
}

/** SHA-256 over what was sent, in an order that does not depend on how it was read. */
function manifestOf(files: readonly PackageFile[], sent: readonly SentFile[]): string {
  const lines = files.map(
    (file, i) => `${file.send.ref}:${String(file.roundNo)}:${sent[i]?.fileSha256 ?? ''}`,
  );
  return createHash('sha256').update(lines.sort().join('\n')).digest('hex');
}

const issueOf = (
  row: typeof handoverPackageIssue.$inferSelect,
  companies: ProjectCompanies,
): HandoverPackageIssue => {
  const { name, nameAr } = companies.named(row.issuedOrgId);
  return {
    id: row.id,
    ref: row.ref,
    transmittalId: row.transmittalId,
    itemCount: row.itemCount,
    manifestSha256: row.manifestSha256,
    supersedesIssueId: row.supersedesIssueId,
    issuedByOrgId: row.issuedOrgId,
    issuedByName: name,
    issuedByNameAr: nameAr,
    issuedAt: row.issuedAt.toISOString(),
  };
};

export class HandoverPackageIssueService {
  constructor(private readonly deps: HandoverPackageIssueDependencies) {}

  async list(tx: TenantTransaction, caller: HandoverCaller): Promise<HandoverPackageIssueList> {
    await this.deps.access.require(tx, caller, 'closeout:view');
    const rows = await tx
      .select()
      .from(handoverPackageIssue)
      .orderBy(desc(handoverPackageIssue.seq))
      .limit(MAX_PACKAGE_ISSUES_LISTED);
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    return { data: rows.map((row) => issueOf(row, companies)) };
  }

  async issue(
    tx: TenantTransaction,
    caller: HandoverCaller,
    input: IssueHandoverPackage,
  ): Promise<HandoverPackageIssue> {
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    await this.requireIssuer(tx, caller, companies);
    if (!companies.mayReceivePackage(input.recipientParticipantIds)) throw notARecipient();

    // Allocated first: the series row is locked, so two issues are made one after the other.
    const { formatted: ref } = await this.deps.numbering.allocateNumber(tx, {
      projectId: caller.projectId,
      series: PACKAGE_ISSUE_SERIES,
    });
    const files = await this.packageFiles(tx, caller.principal.orgId);
    const sent = await this.deps.transmittals.issueForRecord(tx, {
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      fromOrgId: caller.principal.orgId,
      userId: caller.principal.userId,
      recipients: input.recipientParticipantIds.map((participantId) => ({
        participantId,
        kind: 'to',
      })),
      files: files.map((file) => file.send),
    });
    const { transmittalId } = sent;
    return this.keep(tx, caller, companies, { ref, transmittalId, files, sent: sent.files });
  }

  /**
   * A main contractor, with a person who may submit close-out and send a transmittal. The
   * package is the company's whole one, so no discipline is named and a person limited to some is
   * refused.
   */
  private async requireIssuer(
    tx: TenantTransaction,
    caller: HandoverCaller,
    companies: ProjectCompanies,
  ): Promise<void> {
    for (const permission of [
      'closeout:submit',
      'transmittal:create',
      'transmittal:send',
    ] as const) {
      await this.deps.access.require(tx, caller, permission);
    }
    if (!companies.mayIssue(caller.principal.orgId)) throw handoverForbidden();
  }

  /** The files of the accepted round of every accepted item the company provides. */
  private async packageFiles(tx: TenantTransaction, providerOrgId: string): Promise<PackageFile[]> {
    // Locked, so that no item is reopened while it is being sent.
    const items = await tx
      .select()
      .from(closeoutItem)
      .where(
        and(eq(closeoutItem.ownerOrgId, providerOrgId), ne(closeoutItem.status, 'not_applicable')),
      )
      .orderBy(asc(closeoutItem.ref))
      .for('update');
    const open = items.filter((i) => i.required && !['accepted', 'waived'].includes(i.status));
    const accepted = items.filter((i) => i.status === 'accepted');
    if (open.length > 0 || accepted.length === 0) throw packageNotComplete(open.length);

    const rows = await tx
      .select({ round: closeoutItemRound, file: closeoutItemRoundFile })
      .from(closeoutItemRound)
      .innerJoin(closeoutItemRoundFile, eq(closeoutItemRoundFile.roundId, closeoutItemRound.id))
      .where(
        inArray(
          closeoutItemRound.itemId,
          accepted.map((item) => item.id),
        ),
      )
      .orderBy(asc(closeoutItemRoundFile.name), asc(closeoutItemRoundFile.id));
    const files = accepted.flatMap((item) =>
      rows
        .filter((r) => r.round.itemId === item.id && r.round.roundNo === item.acceptedRoundNo)
        .map(({ round, file }): PackageFile => {
          const record = {
            recordType: CLOSEOUT_ITEM_RECORD_TYPE,
            recordId: item.id,
            ref: item.ref,
            disciplineCode: item.disciplineCode,
          };
          return {
            itemId: item.id,
            roundNo: round.roundNo,
            send:
              file.attachmentId === null
                ? { ...record, source: 'drawing', drawingRevisionId: file.drawingRevisionId ?? '' }
                : {
                    ...record,
                    source: 'shared',
                    attachmentId: file.attachmentId,
                    title: item.titleEn ?? item.titleAr ?? item.ref,
                    revisionRef: String(round.roundNo),
                  },
          };
        }),
    );
    if (files.length > MAX_PACKAGE_ISSUE_FILES) throw packageTooLarge();
    return files;
  }

  private async keep(
    tx: TenantTransaction,
    caller: HandoverCaller,
    companies: ProjectCompanies,
    issued: {
      ref: string;
      transmittalId: string;
      files: readonly PackageFile[];
      sent: readonly SentFile[];
    },
  ): Promise<HandoverPackageIssue> {
    const { ref, transmittalId, files, sent } = issued;
    const scope = { tenantId: caller.principal.tenantId, projectId: caller.projectId };
    const latest = (ofCompany?: string) =>
      tx
        .select({ id: handoverPackageIssue.id, seq: handoverPackageIssue.seq })
        .from(handoverPackageIssue)
        .where(ofCompany ? eq(handoverPackageIssue.issuedOrgId, ofCompany) : undefined)
        .orderBy(desc(handoverPackageIssue.seq))
        .limit(1);
    const [last] = await latest();
    const [superseded] = await latest(caller.principal.orgId);
    const row = {
      ...scope,
      id: randomUUID(),
      ref,
      seq: (last?.seq ?? 0) + 1,
      transmittalId,
      itemCount: new Set(files.map((file) => file.itemId)).size,
      manifestSha256: manifestOf(files, sent),
      supersedesIssueId: superseded?.id ?? null,
      issuedBy: caller.principal.userId,
      issuedOrgId: caller.principal.orgId,
      issuedAt: this.deps.clock.now(),
    };
    await tx.insert(handoverPackageIssue).values(row);
    await tx.insert(handoverPackageIssueItem).values(
      files.map((file, i) => ({
        ...scope,
        id: randomUUID(),
        issueId: row.id,
        itemId: file.itemId,
        roundNo: file.roundNo,
        documentVersionId: sent[i]?.documentVersionId ?? '',
        fileSha256: sent[i]?.fileSha256 ?? '',
      })),
    );
    const record = { type: PACKAGE_ISSUE_RECORD_TYPE, id: row.id };
    await noteHandover(this.deps.audit, tx, caller, 'handover.package_issued', record, {
      ref,
      transmittalId,
      itemCount: row.itemCount,
      manifestSha256: row.manifestSha256,
    });
    return issueOf(row, companies);
  }
}
