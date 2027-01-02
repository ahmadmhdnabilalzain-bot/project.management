/**
 * Photos and files of a work inspection, one set per attempt (record type `wir`, id the attempt's).
 * The contractor adds them to a draft, the inspecting consultant to its result as a guest, and
 * nobody else writes. Record grants decide who reads: a set that was never sent is its writer's.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import {
  grtAttachments,
  inspectionAttemptFiles,
  inspectionAttempts,
  inspectionRequests,
  locationNodes,
  participants,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import { MAIN_CONSULTANTS } from './inspection.access.js';

export const INSPECTION_FILES_TYPE = 'wir';

export class InspectionFiles {
  constructor(private readonly grants: Pick<RecordGrantService, 'grant'>) {}

  /** The set of a new attempt, its writer's alone. The transaction is bound to that company. */
  async open(
    tx: TenantTransaction,
    actor: { readonly userId: string; readonly orgId: string },
    attempt: { readonly id: string; readonly tenantId: string; readonly projectId: string },
  ): Promise<void> {
    const { id, tenantId, projectId } = attempt;
    // No `returning`: the row is hidden from its own writer until the grant below exists.
    await tx.insert(inspectionAttemptFiles).values({ id, tenantId, projectId });
    await this.grants.grant(tx, actor, {
      recordType: INSPECTION_FILES_TYPE,
      recordId: id,
      orgId: actor.orgId,
      grantRole: 'originator',
    });
  }

  /** At the send: the inspecting consultant may add to the set, the other main ones read it. */
  async share(
    tx: TenantTransaction,
    actor: { readonly userId: string; readonly orgId: string },
    sent: {
      readonly attemptId: string;
      readonly projectId: string;
      readonly inspectorOrgId: string;
    },
  ): Promise<void> {
    const record = { recordType: INSPECTION_FILES_TYPE, recordId: sent.attemptId };
    await this.grants.grant(tx, actor, {
      ...record,
      orgId: sent.inspectorOrgId,
      grantRole: 'reviewer',
    });
    for (const orgId of await mainConsultants(tx, sent.projectId)) {
      if (orgId === sent.inspectorOrgId || orgId === actor.orgId) continue;
      await this.grants.grant(tx, actor, { ...record, orgId, grantRole: 'copy' });
    }
  }
}

/** The main consultants with a login who are active now: they read every set that was sent. */
export async function mainConsultants(tx: TenantTransaction, projectId: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ orgId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(participants.partyType, [...MAIN_CONSULTANTS]),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(participants.organisationId);
  return rows.map((row) => row.orgId);
}

/** The attempt of a file set and its request, as far as the bound company holds a grant. */
async function setOf(tx: TenantTransaction, projectId: string, attemptId: string) {
  const [row] = await tx
    .select({
      requestId: inspectionRequests.id,
      attemptNo: inspectionAttempts.attemptNo,
      result: inspectionAttempts.result,
      returnedAt: inspectionAttempts.returnedAt,
      submittedBy: inspectionAttempts.submittedBy,
      currentAttemptNo: inspectionRequests.currentAttemptNo,
      status: inspectionRequests.status,
      ownerOrgId: inspectionRequests.ownerOrgId,
      counterpartOrgId: inspectionRequests.counterpartOrgId,
      disciplineCode: inspectionRequests.disciplineCode,
      createdBy: inspectionRequests.createdBy,
      locationPath: locationNodes.path,
    })
    .from(inspectionAttemptFiles)
    .innerJoin(inspectionAttempts, eq(inspectionAttempts.id, inspectionAttemptFiles.id))
    .innerJoin(inspectionRequests, eq(inspectionRequests.id, inspectionAttempts.requestId))
    .leftJoin(locationNodes, eq(locationNodes.id, inspectionRequests.locationNodeId))
    .where(
      and(
        eq(inspectionAttemptFiles.projectId, projectId),
        eq(inspectionAttemptFiles.id, attemptId),
      ),
    );
  return row;
}

/** Of these files, those the bound company may read. A list holds the files of one attempt. */
async function readableBy(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
  fileIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (fileIds.length === 0) return new Set();
  const files = await tx
    .select({
      id: grtAttachments.id,
      uploadedOrgId: grtAttachments.uploadedOrgId,
      attemptId: grtAttachments.recordId,
    })
    .from(grtAttachments)
    .where(inArray(grtAttachments.id, [...fileIds]));
  const sets = new Map<string, Awaited<ReturnType<typeof setOf>>>();
  const readable = new Set<string>();
  for (const file of files) {
    if (file.uploadedOrgId !== orgId) {
      if (!sets.has(file.attemptId)) {
        sets.set(file.attemptId, await setOf(tx, projectId, file.attemptId));
      }
      const set = sets.get(file.attemptId);
      if (set === undefined) continue;
      // A return is not a result: as with the checklist answers, the inspector's stay theirs.
      if (file.uploadedOrgId !== set.ownerOrgId && set.result === null) continue;
    }
    readable.add(file.id);
  }
  return readable;
}

export function inspectionFileRecords(database: Pick<Database, 'withScope'>): AttachableRecordType {
  const scoped = <T>(
    { tenantId, projectId, partyOrgId }: RecordScope,
    work: (tx: TenantTransaction, orgId: string) => Promise<T>,
  ): Promise<T> | undefined =>
    partyOrgId === undefined
      ? undefined
      : database.withScope({ tenantId, projectId, partyOrgId }, (tx) => work(tx, partyOrgId));
  const readable = async (scope: RecordScope, fileIds: readonly string[]) =>
    (await scoped(scope, (tx, orgId) => readableBy(tx, scope.projectId, orgId, fileIds))) ??
    new Set<string>();
  return {
    recordType: INSPECTION_FILES_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'wir:view',
    // Either side's own action on the request; which side may add now is `admitFile`'s answer.
    parentWritePermission: ['wir:edit', 'wir:inspect'],
    resolve: (scope, attemptId) =>
      scoped(scope, async (tx, orgId) => {
        const set = await setOf(tx, scope.projectId, attemptId);
        if (set === undefined) return undefined;
        return {
          tenantId: scope.tenantId,
          projectId: scope.projectId,
          id: attemptId,
          ownerOrgId: set.ownerOrgId,
          assignedOrgId: orgId,
          discipline: set.disciplineCode,
          createdBy: set.createdBy,
          // `wir:inspect` is maker-checker: whoever raised or sent it does not inspect it.
          makerUserIds: [set.createdBy, ...(set.submittedBy === null ? [] : [set.submittedBy])],
          ...(set.locationPath === null ? {} : { locationPath: set.locationPath }),
        };
      }),
    // What the inspector adds is theirs until the result, as the checklist answers are.
    listsReadableOnly: true,
    mayReadFile: async (scope, fileId) => (await readable(scope, [fileId])).has(fileId),
    readableFiles: readable,
    admitFile: async (tx, { projectId, recordId, partyOrgId }) => {
      const found = await setOf(tx, projectId, recordId);
      if (found === undefined) return undefined;
      // The send and the decision lock this row too, so neither passes an upload.
      await tx
        .select({ id: inspectionRequests.id })
        .from(inspectionRequests)
        .where(eq(inspectionRequests.id, found.requestId))
        .for('update');
      const set = await setOf(tx, projectId, recordId);
      if (set === undefined) return undefined;
      const current = set.attemptNo === set.currentAttemptNo;
      const owner = { ownerOrgId: set.ownerOrgId };
      if (partyOrgId === set.ownerOrgId)
        return { ...owner, open: current && set.status === 'draft' };
      if (partyOrgId !== set.counterpartOrgId) return { ...owner, open: false };
      const undecided = set.status === 'submitted' || set.status === 'scheduled';
      return { ...owner, guestMayAdd: true, open: current && undecided };
    },
  };
}
