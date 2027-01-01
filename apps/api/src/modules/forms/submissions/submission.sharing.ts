/**
 * Who besides the company that filled a form in reads it (L-061): the consultants and the client
 * side of the project, for inspection and safety forms, from the first submission on. A consultant's
 * form also goes to the main contractor, when there is exactly one to send it to. They read the
 * submitted revisions; a draft, an opened correction included, stays with its company.
 */
import { PARTY_TYPE_CLASSES, type Principal } from '@pm/policy';
import type { FormDefinition } from '@pm/forms';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { signingMainContractors } from '../../../platform/parties/acting-main-contractor.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { answerLocations } from './submission.answers.js';
import type { SubmissionListRow, SubmissionRepository } from './submission.repository.js';

/** The kinds of template whose submitted forms the other parties read. */
export const SHARED_FORM_KINDS: ReadonlySet<string> = new Set(['inspection', 'safety']);

const VIEWER_CLASSES: ReadonlySet<string> = new Set(['consultant', 'developer']);

/**
 * A form does not say whose work it looked at, so with several main contractors none of them is
 * sent a consultant's findings: they could be another's.
 */
async function inspected(
  tx: TenantTransaction,
  principal: Principal,
  projectId: string,
): Promise<string[]> {
  if (principal.partyType !== 'consultant') return [];
  const mains = await signingMainContractors(tx, projectId);
  return mains.length === 1 ? mains : [];
}

/** Gives each company that is to read a submitted form a read-only copy. */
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
  const readers = [
    ...viewers.map((viewer) => viewer.orgId),
    ...(await inspected(tx, principal, row.projectId)),
  ];
  // In turn: one connection.
  for (const orgId of new Set(readers)) {
    await grants.grant(
      tx,
      { userId: principal.userId },
      { recordType: FORM_SUBMISSION_RECORD_TYPE, recordId: row.id, orgId, grantRole: 'copy' },
    );
  }
}

/** A form as one company reads it. */
export interface SeenSubmission {
  readonly row: SubmissionListRow;
  /**
   * For another company: every place any submitted revision answers. It reads all of them, so a
   * person limited to places must be allowed each one.
   */
  readonly placePaths: readonly string[];
}

/**
 * Its own form as stored, another company's as last submitted. `undefined` for another company's
 * form that was never submitted or is of a kind that is not shared.
 */
export async function asSeenBy(
  tx: TenantTransaction,
  repository: Pick<SubmissionRepository, 'revisions' | 'locationPaths'>,
  orgId: string,
  row: SubmissionListRow,
): Promise<SeenSubmission | undefined> {
  if (row.ownerOrgId === orgId) return { row, placePaths: [] };
  if (!SHARED_FORM_KINDS.has(row.formKind)) return undefined;
  const revisions = await repository.revisions(tx, row.id);
  const latest = revisions.at(-1);
  if (latest === undefined) return undefined;
  const definition = row.document as FormDefinition;
  const answered = revisions.flatMap(({ values }) => answerLocations(definition, values));
  const paths = await repository.locationPaths(
    tx,
    row.projectId,
    answered.map((one) => one.lbsNodeId),
  );
  const place =
    answerLocations(definition, latest.values).find((one) => one.primary)?.lbsNodeId ?? null;
  return {
    row: {
      ...row,
      status: 'submitted',
      revisionNo: latest.revisionNo,
      draftValues: null,
      correctionReason: null,
      locationNodeId: place,
      locationPath: place === null ? null : (paths.get(place) ?? null),
      submittedAt: latest.submittedAt,
    },
    placePaths: [...new Set(paths.values())],
  };
}
