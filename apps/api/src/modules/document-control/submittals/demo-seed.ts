import type { SubmittalFileRole, SubmittalOutcome } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { participants } from '../../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActorContext, WorkflowEngineService } from '../../platform/workflow/index.js';
import { type DemoSheet, demoSubmittalSheet } from '../demo-sheets.js';
import {
  DEMO_SUBMITTALS,
  type DemoSubmittal,
  type DemoSubmittalTarget,
} from './demo-submittals.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import { beginReviewHistory, endReviewHistory } from './review-chain.publish.js';
import type { SubmittalDraftService } from './submittal-draft.service.js';
import type { SubmittalFileService } from './submittal-file.service.js';
import type { SubmittalSubmitService } from './submittal-submit.service.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';
import type { SubmittalRepository } from './submittal.repository.js';
import { submittals } from './submittal.schema.js';
import { SEEDED_UNCHECKED } from './precheck/checked-draft.js';

export { DEMO_SUBMITTALS };

export interface DemoPerson {
  readonly userId: string;
  readonly organisationId: string;
}

export interface DemoSubmittalsContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** Three different people: nobody checks or reviews what they prepared. */
  readonly preparer: DemoPerson;
  readonly checker: DemoPerson;
  readonly reviewer: DemoPerson;
  /** Demo company reference to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
  /** A shop drawing names a place in the work breakdown. */
  readonly wbsNodeId: string;
  /**
   * Puts a scanned file on the revision, as the preparer's upload would, with its canonical copy
   * made: without it the submit is refused. Returns the file's id.
   * `sheet` is the example drawing behind a shop drawing; a material submittal has none yet.
   */
  readonly attachFile: (
    tx: TenantTransaction,
    person: DemoPerson,
    revisionId: string,
    sheet: DemoSheet | undefined,
  ) => Promise<string>;
}

export interface DemoSubmittalsServices {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: SubmittalRepository;
  readonly drafts: Pick<SubmittalDraftService, 'createIn'>;
  readonly files: Pick<SubmittalFileService, 'setFile'>;
  readonly submit: Pick<SubmittalSubmitService, 'submitIn'>;
  readonly engine: Pick<WorkflowEngineService, 'decide'>;
}

/** The seed acts for the people it names; their own rights are the seed data's business. */
const SEEDING: SubmittalAccess = {
  mayView: () => true,
  mayCreate: () => true,
  mayEdit: () => true,
  maySubmit: () => true,
  mayClose: () => true,
  mayDecide: () => true,
};

/** The kinds the demo records use. */
const FILES: Readonly<Partial<Record<SubmittalKind, readonly SubmittalFileRole[]>>> = {
  mas: ['datasheet', 'compliance_statement'],
  shop_drawing: ['primary'],
};

const OUTCOMES: Readonly<Record<'A' | 'B' | 'C' | 'D', SubmittalOutcome>> = {
  A: 'approved',
  B: 'approved_with_comments',
  C: 'revise_and_resubmit',
  D: 'rejected',
};

/**
 * Raises the demo submittals through the module's own use cases, so numbering, grants, the file
 * rules and the review chain apply as for a user. Each record is taken from wherever it stands to
 * its target, one committed step at a time, so a run that failed is finished by the next one and a
 * second run adds nothing.
 *
 * The reviews the seed shows as answered come first, under a chain that asks no signature: a
 * signature stands for a sign-in that happened, and the seed has none to show. Whatever is left
 * open is sent under the product's chain, so a consultant in the demo signs it.
 */
export async function seedDemoSubmittals(
  services: DemoSubmittalsServices,
  context: DemoSubmittalsContext,
): Promise<void> {
  const { preparer, tenantId } = context;
  const answered = DEMO_SUBMITTALS.filter(isAnswered);
  if (await hasUnanswered(services, context, answered)) {
    await inScope(services, context, preparer, (tx) =>
      beginReviewHistory(tx, tenantId, preparer.userId),
    );
    for (const demo of answered) await seedOne(services, context, demo);
  }
  await inScope(services, context, preparer, (tx) =>
    endReviewHistory(tx, tenantId, preparer.userId),
  );
  for (const demo of DEMO_SUBMITTALS.filter((demo) => !isAnswered(demo))) {
    await seedOne(services, context, demo);
  }
}

const isAnswered = ({ target }: DemoSubmittal): boolean =>
  target !== 'contractor_check' && target !== 'in_review';

const UNANSWERED: ReadonlySet<string> = new Set(['draft', 'submitted', 'in_review']);

async function hasUnanswered(
  services: DemoSubmittalsServices,
  context: DemoSubmittalsContext,
  answered: readonly DemoSubmittal[],
): Promise<boolean> {
  for (const demo of answered) {
    const record = await find(services, context, demo);
    if (record === null || UNANSWERED.has(record.state)) return true;
  }
  return false;
}

async function seedOne(
  services: DemoSubmittalsServices,
  context: DemoSubmittalsContext,
  demo: DemoSubmittal,
): Promise<void> {
  const { preparer } = context;
  let record = (await find(services, context, demo)) ?? (await raise(services, context, demo));
  if (record.state === 'draft') {
    for (const role of FILES[demo.kind] ?? []) {
      if (record.files.some((file) => file.role === role)) continue;
      const attachmentId = await inScope(services, context, preparer, (tx) =>
        context.attachFile(tx, preparer, record.revisionId, demoSubmittalSheet(demo.key)),
      );
      record = await services.files.setFile(
        callerOf(context, preparer),
        context.projectId,
        SEEDING,
        { id: record.id, version: record.rowVersion, attachmentId },
        role,
      );
    }
    await inScope(services, context, preparer, async (tx) =>
      services.submit.submitIn(
        tx,
        callerOf(context, preparer),
        await actorOf(tx, context, preparer),
        context.projectId,
        SEEDING,
        { id: record.id, expectedRowVersion: record.rowVersion, checked: SEEDED_UNCHECKED },
      ),
    );
  }
  await review(services, context, demo, record.id);
}

/** Decides the open steps until the record stands where the seed wants it. */
async function review(
  services: DemoSubmittalsServices,
  context: DemoSubmittalsContext,
  demo: DemoSubmittal,
  submittalId: string,
): Promise<void> {
  const { checker, reviewer } = context;
  const target: DemoSubmittalTarget = demo.target;
  if (target === 'contractor_check') return;
  await decide(services, context, submittalId, 'contractorCheck', checker, 'approved');
  if (target === 'in_review') return;
  await decide(
    services,
    context,
    submittalId,
    'consultantReview',
    reviewer,
    OUTCOMES[target],
    demo.comment,
  );
}

/** Does nothing when the step is already decided. */
async function decide(
  services: DemoSubmittalsServices,
  context: DemoSubmittalsContext,
  submittalId: string,
  stepKey: string,
  person: DemoPerson,
  outcome: SubmittalOutcome,
  comment?: string,
): Promise<void> {
  await inScope(services, context, person, async (tx) => {
    const record = await services.repository.find(tx, context.projectId, submittalId);
    if (record === null) {
      throw new Error(`Demo submittals: ${person.organisationId} cannot read ${submittalId}`);
    }
    const step = record.reviewSteps.find((open) => open.stepKey === stepKey);
    if (step === undefined) {
      throw new Error(`Demo submittals: ${submittalId} has not reached "${stepKey}"`);
    }
    if (step.status !== 'open') return;
    await services.engine.decide(tx, {
      actor: await actorOf(tx, context, person),
      instanceId: step.instanceId,
      stepId: step.stepId,
      outcome,
      expectedStepRowVersion: step.rowVersion,
      ...(comment === undefined ? {} : { comment }),
    });
  });
}

/** The record of an earlier run, found by the preparer's company and the title. */
async function find(
  services: DemoSubmittalsServices,
  context: DemoSubmittalsContext,
  demo: DemoSubmittal,
): Promise<Submittal | null> {
  const { projectId, preparer } = context;
  return inScope(services, context, preparer, async (tx) => {
    const rows = await tx
      .select({ id: submittals.id })
      .from(submittals)
      .where(
        and(
          eq(submittals.projectId, projectId),
          eq(submittals.ownerOrgId, preparer.organisationId),
        ),
      );
    for (const { id } of rows) {
      const record = await services.repository.find(tx, projectId, id);
      if (record?.titleEn === demo.titleEn) return record;
    }
    return null;
  });
}

async function raise(
  services: DemoSubmittalsServices,
  context: DemoSubmittalsContext,
  demo: DemoSubmittal,
): Promise<Submittal> {
  const { preparer, projectId } = context;
  const subcontractorOrgId =
    demo.subcontractorCompany === null
      ? undefined
      : context.organisationIds.get(demo.subcontractorCompany);
  if (demo.subcontractorCompany !== null && subcontractorOrgId === undefined) {
    throw new Error(`Demo submittals: unknown organisation "${demo.subcontractorCompany}"`);
  }
  return inScope(services, context, preparer, (tx) =>
    services.drafts.createIn(tx, callerOf(context, preparer), projectId, SEEDING, {
      kind: demo.kind,
      titleEn: demo.titleEn,
      disciplineCode: demo.disciplineCode,
      ...(subcontractorOrgId === undefined
        ? {}
        : { subcontractorOrganisationId: subcontractorOrgId }),
      ...(demo.kind === 'mas'
        ? { specSection: 'See project specification', countryOfOrigin: 'AE' }
        : {
            wbsNodeId: context.wbsNodeId,
            drawingRef: demoSubmittalSheet(demo.key)?.number ?? demo.key.toUpperCase(),
          }),
    }),
  );
}

const callerOf = (context: DemoSubmittalsContext, person: DemoPerson): SubmittalCaller => ({
  tenantId: context.tenantId,
  userId: person.userId,
  orgId: person.organisationId,
});

/** The scope a request of this person would have: the company and its seat on the project. */
async function inScope<T>(
  services: DemoSubmittalsServices,
  context: DemoSubmittalsContext,
  person: DemoPerson,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const { tenantId, projectId } = context;
  const scope = { tenantId, projectId, partyOrgId: person.organisationId };
  const { participantId } = await services.database.withScope(scope, (tx) =>
    actorOf(tx, context, person),
  );
  // A step with a due date records the seat its reminders run under.
  return services.database.withScope({ ...scope, participantId }, work);
}

async function actorOf(
  tx: TenantTransaction,
  context: DemoSubmittalsContext,
  person: DemoPerson,
): Promise<ActorContext> {
  const [participant] = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, context.projectId),
        eq(participants.organisationId, person.organisationId),
      ),
    );
  if (participant === undefined) {
    throw new Error(`Demo submittals: ${person.organisationId} is not on the project`);
  }
  return { ...person, participantId: participant.id };
}
