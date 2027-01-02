/**
 * Who besides the company that filled a form in reads it (L-061): the consultants and the client
 * side of the project, for inspection and safety forms, from the first submission on. They are
 * given a copy of the submitted revisions; a draft, an opened correction included, stays with its
 * company. Whoever joins later is given the same by `share-on-activation.consumer.ts`.
 *
 * A consultant's form also goes to the main contractor, when there is exactly one to send it to.
 * That is decided once, at the first submission: one that takes over later, or that is the only one
 * left when a correction is submitted, may not have done the work inspected.
 */
import { PARTY_TYPE_CLASSES, type Principal } from '@pm/policy';
import type { FormDefinition } from '@pm/forms';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  GrantActor,
  RecordGrantService,
} from '../../../platform/grants/record-grant.service.js';
import { signingMainContractors } from '../../../platform/parties/acting-main-contractor.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { answerLocations } from './submission.answers.js';
import type {
  RevisionRow,
  SubmissionListRow,
  SubmissionRepository,
} from './submission.repository.js';

/** The kinds of template whose submitted forms the other parties read. */
export const SHARED_FORM_KINDS: ReadonlySet<string> = new Set(['inspection', 'safety']);

const VIEWER_CLASSES: ReadonlySet<string> = new Set(['consultant', 'developer']);

/** The consultant and client-side companies of the project that are active and have a login. */
export async function viewerCompanies(tx: TenantTransaction, projectId: string): Promise<string[]> {
  const companies = await tx
    .select({ orgId: participants.organisationId, partyType: participants.partyType })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    );
  const viewers = companies.filter(({ partyType }) =>
    VIEWER_CLASSES.has(PARTY_TYPE_CLASSES[partyType] ?? ''),
  );
  return [...new Set(viewers.map((viewer) => viewer.orgId))];
}

/**
 * A submission reads who is active before it commits, so a company activated in between would miss
 * it. Each submission holds this lock, shared, until it commits; the consumer takes it alone once
 * before it reads the forms. Whoever reads the companies afterwards sees the new one.
 */
const sharingLock = (projectId: string) => sql`hashtextextended(${`forms.share:${projectId}`}, 0)`;

/** Returns once every submission that may not have seen a just activated company has committed. */
export async function awaitSubmissionsInFlight(
  tx: TenantTransaction,
  projectId: string,
): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${sharingLock(projectId)})`);
}

/** Gives each of `viewers` a read-only copy of one submitted form. Granting again is a no-op. */
export async function grantCopies(
  tx: TenantTransaction,
  grants: Pick<RecordGrantService, 'grant'>,
  actor: GrantActor | 'system',
  form: { readonly id: string; readonly ownerOrgId: string },
  viewers: readonly string[],
): Promise<void> {
  // In turn: one connection.
  for (const orgId of viewers.filter((viewer) => viewer !== form.ownerOrgId)) {
    await grants.grant(tx, actor, {
      recordType: FORM_SUBMISSION_RECORD_TYPE,
      recordId: form.id,
      orgId,
      grantRole: 'copy',
    });
  }
}

/**
 * A form does not say whose work it looked at, so with several main contractors none of them is
 * sent a consultant's findings: they could be another's.
 */
async function inspected(
  tx: TenantTransaction,
  principal: Principal,
  form: Pick<SubmissionListRow, 'projectId' | 'revisionNo'>,
): Promise<string[]> {
  // A copy already given stays, and reads every later revision.
  if (principal.partyType !== 'consultant' || form.revisionNo !== 1) return [];
  const mains = await signingMainContractors(tx, form.projectId);
  return mains.length === 1 ? mains : [];
}

/** Shares a form just submitted, if it is of a kind the others read. */
export async function shareSubmitted(
  tx: TenantTransaction,
  grants: Pick<RecordGrantService, 'grant'>,
  principal: Principal,
  row: SubmissionListRow,
): Promise<void> {
  if (!SHARED_FORM_KINDS.has(row.formKind)) return;
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${sharingLock(row.projectId)})`);
  const readers = [
    ...(await viewerCompanies(tx, row.projectId)),
    ...(await inspected(tx, principal, row)),
  ];
  await grantCopies(tx, grants, { userId: principal.userId }, row, [...new Set(readers)]);
}

/** A form as one company reads it. */
export interface SeenSubmission {
  readonly row: SubmissionListRow;
  /**
   * For another company: every place any submitted revision answers. It reads all of them, so a
   * person limited to places must be allowed each one.
   */
  readonly placePaths: readonly string[];
  /**
   * Another company's form only: the revisions `placePaths` was read from. The answer is built
   * from these, never from a second read that a correction may have overtaken.
   */
  readonly revisions?: readonly RevisionRow[];
}

type Reading = Pick<SubmissionRepository, 'revisionsOf' | 'locationPaths'>;

/** Another company's rows with the places their revisions name, in two queries for all of them. */
export async function withPlaces(
  tx: TenantTransaction,
  repository: Reading,
  projectId: string,
  rows: readonly SubmissionListRow[],
): Promise<SeenSubmission[]> {
  const revisions = await repository.revisionsOf(
    tx,
    rows.map((row) => row.id),
  );
  const chosen = new Map(
    rows.map((row) => [
      row.id,
      revisions
        .filter(({ submissionId }) => submissionId === row.id)
        .flatMap(({ values }) => answerLocations(row.document as FormDefinition, values))
        .map((one) => one.lbsNodeId),
    ]),
  );
  const paths = await repository.locationPaths(tx, projectId, [...chosen.values()].flat());
  return rows.map((row) => ({
    row,
    revisions: revisions.filter(({ submissionId }) => submissionId === row.id),
    placePaths: [...new Set((chosen.get(row.id) ?? []).flatMap((id) => paths.get(id) ?? []))],
  }));
}

/**
 * Its own form as stored, another company's as last submitted. `undefined` for a form the company
 * was not given, and for one that does not exist.
 */
export async function asSeen(
  tx: TenantTransaction,
  repository: Reading & Pick<SubmissionRepository, 'find' | 'findShared'>,
  projectId: string,
  id: string,
  options?: { readonly lock?: boolean },
): Promise<SeenSubmission | undefined> {
  const own = await repository.find(tx, projectId, id, options);
  if (own !== undefined) return { row: own, placePaths: [] };
  const shared = await repository.findShared(tx, projectId, id);
  if (shared === undefined) return undefined;
  const [seen] = await withPlaces(tx, repository, projectId, [shared]);
  return seen;
}
