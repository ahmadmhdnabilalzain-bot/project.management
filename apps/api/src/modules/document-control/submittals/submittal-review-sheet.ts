/**
 * The documents of a decision (docs/design/document-jobs.md §5): the review sheet and the
 * stamped drawing. Asked for in the decision's
 * own transaction, scoped to the company that decides, with a snapshot of what that company reads.
 * Everything on it is something whoever reads the step's result may read: no amounts, no name of a
 * site worker, and never the contractor's internal check.
 */
import { DEFAULT_SUBMITTAL_OUTCOME_CODES, type SubmittalOutcome } from '@pm/contracts';
import {
  type ReviewSheetData,
  reviewerRoleName,
  reviewSheetV1,
  MAX_REVIEWED_DOCUMENTS,
} from '@pm/doc-templates';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import {
  grtAttachments,
  organisations,
  projects,
  submittalFiles,
  submittalRevisions,
  submittals,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requestDocumentRender } from '../../../platform/documents/jobs/request-document-render.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { ParticipationRepository } from '../../auth-session/repositories/participation.repository.js';
import { flattenSteps, TemplateRepository } from '../../platform/workflow/index.js';
import type { StepHookContext } from '../../platform/workflow/ports.js';
import {
  approvalStillOpen,
  INTERNAL_STEP_KEYS,
  isReviewStepKey,
  REVIEW_STEPS,
} from './domain/review-chain.js';
import { hasHseReview } from './domain/review-chain.js';
import { sendsBack } from './domain/resubmission-due.js';
import { asSigned, type Paper, papersOf } from './domain/review-papers.js';
import { dubaiDate, dubaiTime, sheetLine, sheetParagraph } from './domain/review-sheet-text.js';
import { isSubmittalOutcome } from './domain/review-view.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import { findDecisionSignature } from '../../signatures/signature-read.repository.js';
import { actionRequiredByDefault } from '../markup/domain/stamp-rules.js';
import { NO_ORGANISATION_STAMPS, type OrganisationStamps } from './organisation-stamps.js';
import type { SubmittalReviewRepository } from './submittal-review.repository.js';
import { requestStampedFiles } from './submittal-review-stamp.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';

/** Projects hold no document language yet (design §2.2). */
const LOCALE = 'en';
const APPROVER_UNNAMED = 'the next approver';

export interface ReviewSheetRequests {
  /** Asks for the sheet of the step just decided, if that step has one. */
  request(tx: TenantTransaction, context: StepHookContext, resubmitBy?: string): Promise<void>;
}

/** The decisions a sheet can report: a person's, on a step whose result leaves their company. */
function reportable(decisions: StepHookContext['decisions']) {
  return decisions.flatMap((decision) => {
    const { actorId, actorOrganisationId, outcome, stepKey } = decision;
    if (INTERNAL_STEP_KEYS.has(stepKey) || !isSubmittalOutcome(outcome)) return [];
    if (actorId === null || actorOrganisationId === null) return [];
    return [{ ...decision, outcome, actorId, actorOrganisationId }];
  });
}

type Reported = ReturnType<typeof reportable>[number];

async function revisionUnderReview(tx: TenantTransaction, context: StepHookContext) {
  const [found] = await tx
    .select({
      revision: submittalRevisions,
      number: submittals.ref,
      kind: submittals.kind,
      projectName: projects.name,
      projectCode: projects.code,
    })
    .from(submittalRevisions)
    .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
    .innerJoin(projects, eq(projects.id, submittalRevisions.projectId))
    .where(
      and(
        eq(submittalRevisions.workflowInstanceId, context.instanceId),
        eq(submittalRevisions.workflowCycle, context.cycle),
      ),
    );
  if (found === undefined) {
    throw new Error(`No revision of a submittal runs on instance ${context.instanceId}.`);
  }
  return found;
}

async function organisationName(tx: TenantTransaction, id: string | null) {
  if (id === null) return undefined;
  const [row] = await tx
    .select({ name: organisations.legalNameEn })
    .from(organisations)
    .where(eq(organisations.id, id));
  return sheetLine(row?.name, 160);
}

/** The host company of the installation: the letterhead is theirs (design §2.2). */
async function hostName(tx: TenantTransaction): Promise<string | undefined> {
  const [row] = await tx
    .select({ name: organisations.legalNameEn })
    .from(organisations)
    .where(eq(organisations.tenantOwned, true))
    .orderBy(asc(organisations.createdAt), asc(organisations.id))
    .limit(1);
  return sheetLine(row?.name, 160);
}

async function personName(tx: TenantTransaction, userId: string) {
  const [row] = await tx
    .select({ name: users.displayName })
    .from(users)
    .where(eq(users.id, userId));
  return sheetLine(row?.name, 120);
}

/** What a document may say about the signature of a decision: only what its stored row holds. */
async function signatureOf(tx: TenantTransaction, signatureEventId: string | null) {
  if (signatureEventId === null) return undefined;
  const found = await findDecisionSignature(tx, signatureEventId);
  if (found === undefined) return undefined;
  const signerName = await personName(tx, found.signerUserId);
  if (signerName === undefined) return undefined;
  return {
    signerName,
    // The role sealed into the signature, which the card of the signature shows too.
    signerPosition: reviewerRoleName([found.roleKey], LOCALE),
    signedOn: dubaiDate(found.signedAt),
    signedAt: dubaiTime(found.signedAt),
    reference: found.evidenceSha256.slice(0, 12),
  };
}

/** When the turn of this step began and was due. The consultant's date is the one the record keeps. */
function datesOfTurn({ step }: StepHookContext, stepKey: string, reviewDueOn: string | null) {
  // Reviews side by side open together and share their term, so the open step's times serve both.
  const due = stepKey === 'consultantReview' ? reviewDueOn : step.dueAt && dubaiDate(step.dueAt);
  return {
    ...(step.openedAt === null ? {} : { receivedOn: dubaiDate(step.openedAt) }),
    ...(due === null ? {} : { dueOn: due }),
  };
}

/** The files of the revision that were given a role, in the order they were added. */
async function reviewedFiles(tx: TenantTransaction, revisionId: string) {
  return tx
    .select({ name: grtAttachments.originalFilename })
    .from(submittalFiles)
    .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
    .where(
      and(eq(submittalFiles.submittalRevisionId, revisionId), ne(grtAttachments.status, 'deleted')),
    )
    .orderBy(asc(submittalFiles.createdAt), asc(submittalFiles.id));
}

function documentsOf(
  files: readonly { readonly name: string }[],
  ref: string,
  revision: string,
): ReviewSheetData['documents'] {
  const listed = files.map((file, index) => ({
    number: `${ref}-${String(index + 1)}`,
    title: sheetLine(file.name, 240) ?? ref,
    revision,
  }));
  if (listed.length <= MAX_REVIEWED_DOCUMENTS) return listed;
  const kept = MAX_REVIEWED_DOCUMENTS - 1;
  return [
    ...listed.slice(0, kept),
    { number: ref, title: `and ${String(listed.length - kept)} further files`, revision },
  ];
}

/** Only a paper that sends the submittal back names the date to send it again by. */
const datedAgain = (prints: SubmittalOutcome, date: string | undefined) =>
  date === undefined || !sendsBack(prints) ? {} : { resubmitBy: date };

export class SubmittalReviewSheets implements ReviewSheetRequests {
  constructor(
    private readonly outbox: Outbox,
    private readonly reviews: Pick<SubmittalReviewRepository, 'companyOfStep'>,
    private readonly stamps: OrganisationStamps = NO_ORGANISATION_STAMPS,
    private readonly templates: Pick<TemplateRepository, 'load'> = new TemplateRepository(),
    private readonly people: Pick<
      ParticipationRepository,
      'findSeat'
    > = new ParticipationRepository(),
  ) {}

  async request(
    tx: TenantTransaction,
    context: StepHookContext,
    resubmitBy?: string,
  ): Promise<void> {
    if (context.cause.kind !== 'person') return;
    const decided = reportable(context.decisions);
    const current = decided.find((each) => each.stepId === context.step.id);
    if (current === undefined) return;
    const found = await revisionUnderReview(tx, context);
    const sideBySide = hasHseReview(found.kind as SubmittalKind);
    // The transaction is scoped to the company that decides now, and only it may ask for a
    // document: also for the paper of the review that answered before, which may be another's.
    const asking = { orgId: current.actorOrganisationId, userId: current.actorId };
    for (const paper of papersOf(sideBySide, current, decided)) {
      await this.print(tx, context, { found, asking }, paper, resubmitBy);
    }
  }

  private async print(
    tx: TenantTransaction,
    context: StepHookContext,
    {
      found,
      asking,
    }: {
      readonly found: Awaited<ReturnType<typeof revisionUnderReview>>;
      readonly asking: { readonly orgId: string; readonly userId: string };
    },
    paper: Paper<Reported>,
    resubmitBy: string | undefined,
  ): Promise<void> {
    const { decision, prints, stamped } = paper;
    const { revision } = found;
    const host = await hostName(tx);
    const deciding = await organisationName(tx, decision.actorOrganisationId);
    const submittedBy = await organisationName(tx, revision.ownerOrgId);
    const { number: ref, projectCode } = found;
    if (ref === null || projectCode === null || revision.submittedAt === null) {
      throw new Error(`Revision ${revision.id} was decided without having been sent.`);
    }
    if (deciding === undefined || submittedBy === undefined) {
      throw new Error(`A company of revision ${revision.id} has no name.`);
    }
    const revisionLabel = String(revision.revisionNo);
    const chain = await this.chainAfter(tx, context, prints);
    const comment = sheetParagraph(decision.comment, 4000);
    const subcontractor = await organisationName(tx, revision.subcontractorOrgId);
    const specSection = sheetLine(revision.specSection, 80);
    const signed = await signatureOf(tx, decision.signatureEventId);
    // The role on this project: the sealed one of a signature, else the seat's.
    const seat = await this.people.findSeat(
      tx,
      revision.tenantId,
      decision.actorId,
      revision.projectId,
    );
    const position =
      signed?.signerPosition ??
      reviewerRoleName(seat?.roles.map((role) => role.roleKey) ?? [], LOCALE);
    const who = {
      reviewerName: (await personName(tx, decision.actorId)) ?? position,
      reviewerPosition: position,
    };
    // The first date named stands, also on the paper of the review that answers after it.
    const again = datedAgain(prints, revision.resubmissionDueOn ?? resubmitBy);
    // A paper that prints another code than the one signed carries no signature (design 02 §2.4.6).
    const { note, stampSignature } = asSigned(paper, who.reviewerName, signed);
    const signature = stampSignature === undefined ? {} : { signature: stampSignature };
    const data: ReviewSheetData = {
      project: { name: sheetLine(found.projectName, 160) ?? projectCode, code: projectCode },
      submittal: {
        number: ref,
        title: sheetLine(revision.titleEn, 240) ?? sheetLine(revision.titleAr, 240) ?? ref,
        kind: found.kind as SubmittalKind,
        revision: revisionLabel,
        submittedOn: dubaiDate(revision.submittedAt),
        ...(specSection === undefined ? {} : { specSection }),
      },
      submittedBy,
      ...(subcontractor === undefined ? {} : { subcontractor }),
      documents: documentsOf(await reviewedFiles(tx, revision.id), ref, revisionLabel),
      review: {
        outcome: prints,
        organisation: deciding,
        ...who,
        reviewedOn: dubaiDate(decision.decidedAt),
        ...datesOfTurn(context, decision.stepKey, revision.reviewDueOn),
        ...again,
        chain,
      },
      comments: [
        ...(note === undefined ? [] : [{ text: note, requiresAction: false }]),
        ...(comment === undefined
          ? []
          : [{ text: comment, requiresAction: actionRequiredByDefault(decision.outcome) }]),
      ],
      // The company's own stamp image and seal are M03-5a; until then the sheet draws the words.
      stamp: { name: deciding },
      ...signature,
    };
    const act = {
      projectId: revision.projectId,
      recordType: SUBMITTAL_REVISION_RECORD_TYPE,
      recordId: revision.id,
      causeId: decision.id,
      causeStepId: decision.stepId,
      ...asking,
      locale: LOCALE,
      theme: { organisation: host ?? deciding },
    } as const;
    await requestDocumentRender(tx, this.outbox, { ...act, template: reviewSheetV1, data });
    if (!stamped) return;
    await requestStampedFiles(
      tx,
      { outbox: this.outbox, stamps: this.stamps },
      {
        ...act,
        // The seal on the file is that of the company whose answer is stamped.
        sealOrgId: decision.actorOrganisationId,
        stamp: {
          outcome: prints,
          organisation: deciding,
          ...who,
          reviewedOn: dubaiDate(decision.decidedAt),
          reviewedAt: dubaiTime(decision.decidedAt),
          reference: ref,
          revision: revisionLabel,
          ...again,
          chain,
          ...signature,
        },
      },
    );
  }

  /**
   * Whether an approval is still open after this step, and whose it is (RULINGS §17). Only a code
   * that approves can leave one: a return or a rejection ends the round.
   */
  private async chainAfter(
    tx: TenantTransaction,
    context: StepHookContext,
    outcome: SubmittalOutcome,
  ): Promise<ReviewSheetData['review']['chain']> {
    const code = DEFAULT_SUBMITTAL_OUTCOME_CODES[outcome];
    if (code !== 'A' && code !== 'B') return { complete: true };
    const next = await this.nextStep(tx, context);
    if (next === undefined) return { complete: true };
    const company = isReviewStepKey(next)
      ? await this.reviews.companyOfStep(tx, context.instanceId, REVIEW_STEPS[next].fact)
      : null;
    return { complete: false, awaiting: sheetLine(company, 160) ?? APPROVER_UNNAMED };
  }

  /** A step of this stage or a later one that nobody has decided, by its key. */
  private async nextStep(
    tx: TenantTransaction,
    context: StepHookContext,
  ): Promise<string | undefined> {
    const { rows } = await tx.execute<{ template_key: string; template_version: number }>(sql`
      select template_key, template_version from workflow_instance_all
       where id = ${context.instanceId}`);
    const [instance] = rows;
    if (instance === undefined) throw new Error(`No instance ${context.instanceId}.`);
    const { definition } = await this.templates.load(
      tx,
      instance.template_key,
      instance.template_version,
    );
    const decided = new Set(context.decisions.map((decision) => decision.stepKey));
    return approvalStillOpen(
      flattenSteps(definition).map(({ step, stageIndex }) => ({ key: step.key, stageIndex })),
      context.step.stageIndex,
      decided,
    );
  }
}
