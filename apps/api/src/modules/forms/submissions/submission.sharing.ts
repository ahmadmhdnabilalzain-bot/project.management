/**
 * Who besides the company that filled a form in reads it (L-061): the consultants and the client
 * side of the project, for inspection and safety forms, from the first submission on. They read
 * the submitted revisions; a draft, an opened correction included, stays with its company.
 */
import { PARTY_TYPE_CLASSES, type Principal } from '@pm/policy';
import type { FormDefinition } from '@pm/forms';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { answerLocations } from './submission.answers.js';
import type { SubmissionListRow, SubmissionRepository } from './submission.repository.js';

/** The kinds of template whose submitted forms the other parties read. */
export const SHARED_FORM_KINDS: ReadonlySet<string> = new Set(['inspection', 'safety']);

const VIEWER_CLASSES: ReadonlySet<string> = new Set(['consultant', 'developer']);

/** Gives each consultant and client-side company of the project a read-only copy. */
export async function shareSubmitted(
  tx: TenantTransaction,
  grants: Pick<RecordGrantService, 'grant'>,
  principal: Principal,
  row: SubmissionListRow,
): Promise<void> {
  if (!SHARED_FORM_KINDS.has(row.formKind)) return;
  const companies = await tx
    .selectDistinct({ orgId: participants.organisationId, partyType: participants.partyType })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, row.projectId),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
        ne(participants.organisationId, row.ownerOrgId),
      ),
    );
  const viewers = companies.filter(({ partyType }) =>
    VIEWER_CLASSES.has(PARTY_TYPE_CLASSES[partyType] ?? ''),
  );
  // In turn: one connection.
  for (const orgId of new Set(viewers.map((viewer) => viewer.orgId))) {
    await grants.grant(
      tx,
      { userId: principal.userId },
      { recordType: FORM_SUBMISSION_RECORD_TYPE, recordId: row.id, orgId, grantRole: 'copy' },
    );
  }
}

/**
 * The form as this company reads it: its own as stored, another company's as last submitted.
 * `undefined` for another company's form that was never submitted.
 */
export async function asSeenBy(
  tx: TenantTransaction,
  repository: Pick<SubmissionRepository, 'revisions' | 'locationPaths'>,
  principal: Principal,
  row: SubmissionListRow,
): Promise<SubmissionListRow | undefined> {
  if (row.ownerOrgId === principal.orgId) return row;
  if (!SHARED_FORM_KINDS.has(row.formKind)) return undefined;
  const latest = (await repository.revisions(tx, row.id)).at(-1);
  if (latest === undefined) return undefined;
  const place =
    answerLocations(row.document as FormDefinition, latest.values).find((one) => one.primary)
      ?.lbsNodeId ?? null;
  const paths = await repository.locationPaths(tx, row.projectId, place === null ? [] : [place]);
  return {
    ...row,
    status: 'submitted',
    revisionNo: latest.revisionNo,
    draftValues: null,
    correctionReason: null,
    locationNodeId: place,
    locationPath: place === null ? null : (paths.get(place) ?? null),
    submittedAt: latest.submittedAt,
  };
}
