import { PROBLEM_CODES } from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { reviewSheetsFor, stampedFilesFor } from '../submittals/domain/review-view.js';
import { submittalAccess, submittalResourceOf } from '../submittals/submittal.access.js';
import type { Submittal } from '../submittals/submittal.model.js';
import type { SubmittalRepository } from '../submittals/submittal.repository.js';
import { hidden, sendErrors } from './send.errors.js';
import type { SendRepository } from './send.repository.js';

/**
 * What may be sent, by whom and to whom. The route asks before it records a send, and the worker
 * asks again, with the sender's seat of that moment, before anything leaves.
 */

/** A send is larger than a mail server takes long before the upload limit of the platform. */
export const MAX_ATTACHMENTS_BYTES = 15 * 1024 * 1024;
const ANSWERED = new Set(['approved', 'approved_with_comments', 'returned', 'rejected']);

export interface SendRuleSources {
  readonly repository: Pick<
    SendRepository,
    'lockContact' | 'subcontractorOf' | 'recordOnlyParticipantOf' | 'files'
  >;
  readonly submittals: Pick<SubmittalRepository, 'find'>;
}

/** What of an answered revision somebody wants to hand over. */
export interface HandOverQuestion {
  readonly principal: Principal;
  readonly projectId: string;
  readonly submittalId: string;
  readonly revisionNo: number;
  readonly attachmentIds: readonly string[];
  readonly now: Date;
}

export interface SendQuestion extends HandOverQuestion {
  readonly contactId: string;
}

export async function readableSubmittal(
  sources: Pick<SendRuleSources, 'submittals'>,
  tx: TenantTransaction,
  {
    principal,
    projectId,
    submittalId,
  }: Pick<SendQuestion, 'principal' | 'projectId' | 'submittalId'>,
): Promise<Submittal> {
  const found = await sources.submittals.find(tx, projectId, submittalId);
  if (found === null || !submittalAccess(principal, projectId).mayView(found)) throw hidden();
  return found;
}

/** The company that sent the submittal sends the answer on, by whoever holds the right. */
export function assertMaySend(principal: Principal, projectId: string, record: Submittal): void {
  const permission: Permission = 'submittal:send_subcontractor';
  const resource = submittalResourceOf(principal, projectId, record);
  if (
    record.ownerOrgId !== principal.orgId ||
    decide({ principal, permission, resource }).effect !== 'allow'
  ) {
    throw new DomainError(PROBLEM_CODES.forbidden, 403, 'You may not send this submittal on.');
  }
}

/** The rules that hold however it leaves: by mail or on paper. */
export async function assertHandOver(
  sources: SendRuleSources,
  tx: TenantTransaction,
  question: HandOverQuestion,
) {
  const { principal, projectId } = question;
  const found = await readableSubmittal(sources, tx, question);
  assertMaySend(principal, projectId, found);
  const revision = found.revisions.find((entry) => entry.revisionNo === question.revisionNo);
  if (revision === undefined) throw hidden();
  if (!ANSWERED.has(revision.state)) throw sendErrors.answerNotReturned();
  // The subcontractor may build from what is sent, so only the newest answer leaves.
  const replaced = found.revisions.some(
    (later) => later.revisionNo > revision.revisionNo && ANSWERED.has(later.state),
  );
  if (replaced) throw sendErrors.superseded();

  const orgId = await sources.repository.subcontractorOf(tx, revision.id);
  const participantId =
    orgId === null ? null : await sources.repository.recordOnlyParticipantOf(tx, projectId, orgId);
  if (orgId === null || participantId === null) {
    throw sendErrors.notSubcontractorWork('This revision names no subcontractor on record.');
  }
  const files = await chosenFiles(sources, tx, question, found, revision.id);
  return { found, revision, files, subcontractor: { orgId, participantId } };
}

/** Every rule of a send by email; throws the refusal of the first one that does not hold. */
export async function assertSendable(
  sources: SendRuleSources,
  tx: TenantTransaction,
  question: SendQuestion,
) {
  const handOver = await assertHandOver(sources, tx, question);
  const contact = await sources.repository.lockContact(tx, question.projectId, question.contactId);
  if (contact === null) {
    throw new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'There is no such contact.', {
      fieldErrors: [{ path: 'contactId', message: 'UNKNOWN' }],
    });
  }
  if (contact.state !== 'confirmed') {
    throw sendErrors.unconfirmed('Nothing is sent until a second person confirmed the contact.');
  }
  if (contact.subcontractorOrgId !== handOver.subcontractor.orgId) {
    throw sendErrors.notSubcontractorWork('This revision is not that subcontractor’s work.');
  }
  // A mail server takes far less than a person carries.
  const total = handOver.files.reduce((sum, file) => sum + file.sizeBytes, 0);
  if (total > MAX_ATTACHMENTS_BYTES) throw sendErrors.tooLarge(handOver.files);
  return { ...handOver, contact };
}

/** The documents of this revision the sender is told of, narrowed to the ones chosen. */
async function chosenFiles(
  { repository }: SendRuleSources,
  tx: TenantTransaction,
  { principal, attachmentIds, now }: HandOverQuestion,
  found: Submittal,
  revisionId: string,
) {
  const { orgId } = principal;
  const offered = new Map(
    [
      ...stampedFilesFor(found.reviewSheets, orgId, now).map((document) => ({
        ...document,
        kind: 'stamped' as const,
      })),
      ...reviewSheetsFor(found.reviewSheets, orgId, now).map((document) => ({
        ...document,
        kind: 'sheet' as const,
      })),
    ].flatMap((document) =>
      document.revisionId === revisionId && document.file !== null
        ? [[document.file.attachmentId, document.kind] as const]
        : [],
    ),
  );
  const chosen = [...new Set(attachmentIds)];
  const stored = await repository.files(
    tx,
    chosen.filter((id) => offered.has(id)),
  );
  const byId = new Map(stored.map((file) => [file.attachmentId, file]));
  const files = chosen.map((id) => {
    const file = byId.get(id);
    const kind = offered.get(id);
    if (file === undefined || kind === undefined) throw sendErrors.fileNotSendable(id);
    return { ...file, kind };
  });
  return files;
}
