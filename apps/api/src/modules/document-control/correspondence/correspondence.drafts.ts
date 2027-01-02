/** What a draft may name, and the columns a create or a change writes. */
import { isInstruction, type UpdateCorrespondenceRequest } from '@pm/contracts';
import type { correspondence } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  badReference,
  instructionNeedsDiscipline,
  notAllowed,
  notInstructable,
} from './correspondence.errors.js';
import type { Correspondence, CorrespondenceAccess } from './correspondence.model.js';
import type { CorrespondenceRepository } from './correspondence.repository.js';
import { kindsOf, mayReceiveInstruction } from './domain/correspondence-rules.js';

export type Changes = Partial<typeof correspondence.$inferInsert>;

/** The fields of a draft as they will stand, whether it is new or being changed. */
export interface Draft {
  readonly kind: Correspondence['kind'];
  readonly toOrganisationId: string;
  readonly disciplineCode: string | null;
  readonly copyToOrganisationIds: readonly string[];
  readonly repliesToId: string | null;
  readonly replyBy: string | null;
  readonly locationNodeId: string | null;
}

export const draftOf = (record: Correspondence): Draft => ({
  kind: record.kind,
  toOrganisationId: record.addressedOrgId,
  disciplineCode: record.disciplineCode,
  copyToOrganisationIds: record.copyOrgIds,
  repliesToId: record.repliesToId,
  replyBy: record.replyBy,
  locationNodeId: record.locationNodeId,
});

/** A field not sent stays; one sent as null is cleared. */
const keptOr = <T>(sent: T | undefined, stored: T): T => (sent === undefined ? stored : sent);

export function draftAfter(record: Correspondence, input: UpdateCorrespondenceRequest): Draft {
  const before = draftOf(record);
  return {
    kind: before.kind,
    toOrganisationId: keptOr(input.toOrganisationId, before.toOrganisationId),
    disciplineCode: keptOr(input.disciplineCode, before.disciplineCode),
    copyToOrganisationIds: keptOr(input.copyToOrganisationIds, before.copyToOrganisationIds),
    repliesToId: keptOr(input.repliesToId, before.repliesToId),
    replyBy: keptOr(input.replyBy, before.replyBy),
    locationNodeId: keptOr(input.locationNodeId, before.locationNodeId),
  };
}

/** The columns a create or a change writes; a field not sent stays as it is. */
export function columnsOf(input: UpdateCorrespondenceRequest): Changes {
  const { toOrganisationId, copyToOrganisationIds: _copies, ...same } = input;
  return Object.fromEntries(
    Object.entries({ ...same, addressedOrgId: toOrganisationId }).filter(
      ([, value]) => value !== undefined,
    ),
  );
}

/**
 * What a draft may name: companies that work on the project, a contractor for an instruction, a
 * location of the project, and a record of a thread the writer's company is part of.
 */
export async function checkDraft(
  repository: CorrespondenceRepository,
  tx: TenantTransaction,
  projectId: string,
  ownerOrgId: string,
  access: CorrespondenceAccess,
  draft: Draft,
): Promise<{ readonly locationPath: string | null; readonly copyOrgIds: string[] }> {
  const working = await repository.workingCompanies(tx, projectId);
  const to = working.get(draft.toOrganisationId);
  if (draft.toOrganisationId === ownerOrgId || to === undefined) {
    throw badReference('company written to');
  }
  const writes = kindsOf(working.get(ownerOrgId)?.partyTypes ?? []);
  if (!writes.includes(draft.kind)) throw notAllowed();
  if (isInstruction(draft.kind)) {
    if (!mayReceiveInstruction(to.partyTypes)) throw notInstructable();
    if (draft.disciplineCode === null) throw instructionNeedsDiscipline();
  }
  const copyOrgIds = [...new Set(draft.copyToOrganisationIds)];
  const isStranger = (id: string) =>
    id === ownerOrgId || id === draft.toOrganisationId || !working.has(id);
  if (copyOrgIds.some(isStranger)) throw badReference('company copied to');
  if (draft.repliesToId !== null)
    await checkThread(repository, tx, projectId, ownerOrgId, access, draft);
  if (draft.locationNodeId === null) return { locationPath: null, copyOrgIds };
  const locationPath = await repository.locationPath(tx, projectId, draft.locationNodeId);
  if (locationPath === null) throw badReference('location');
  return { locationPath, copyOrgIds };
}

/** The record answered was sent between the writer and the company now written to. */
async function checkThread(
  repository: CorrespondenceRepository,
  tx: TenantTransaction,
  projectId: string,
  ownerOrgId: string,
  access: CorrespondenceAccess,
  draft: Draft,
): Promise<void> {
  const answered =
    draft.repliesToId === null ? null : await repository.find(tx, projectId, draft.repliesToId);
  const isBetweenTheTwo =
    answered !== null &&
    // Row security opens a record to the whole company; a person's trade and places narrow it.
    access.mayView(answered) &&
    answered.state !== 'draft' &&
    answered.state !== 'voided' &&
    ((answered.ownerOrgId === ownerOrgId && answered.addressedOrgId === draft.toOrganisationId) ||
      (answered.addressedOrgId === ownerOrgId && answered.ownerOrgId === draft.toOrganisationId));
  if (!isBetweenTheTwo) throw badReference('record answered');
  // Answering moves the other record and confirms its receipt: the person must be able to do both.
  const movesIt = answered.addressedOrgId === ownerOrgId;
  if (movesIt && !(access.mayReply(answered) && access.mayAcknowledge(answered))) {
    throw notAllowed();
  }
}
