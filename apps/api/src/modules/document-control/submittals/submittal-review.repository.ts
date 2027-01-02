import { and, type AnyColumn, eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { WorkflowStepStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import {
  grtAttachments,
  grtDocumentJobs,
  grtDocumentRenderJobs,
  organisations,
} from '../../../platform/database/schema/index.js';
import { grtConversionJobs } from '../../../platform/documents/jobs/conversion-job.schema.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import {
  flattenSteps,
  stepOutcomePermissions,
  StepStandIns,
  TemplateRepository,
  type StepDefinition,
  type StepState,
} from '../../platform/workflow/index.js';
import type { ReviewSheetRecord, ReviewStepRecord } from './domain/review-view.js';
import type { SubmittalState } from './domain/submittal-state.js';
import { INTERNAL_STEP_KEYS } from './domain/review-chain.js';
import {
  SUBMITTAL_REVISION_RECORD_TYPE,
  submittalClarificationAnswers,
  submittalReviewSteps,
} from './submittal.schema.js';
import { SubmittalReviewersRepository } from './submittal-reviewers.repository.js';

export interface OpenedReviewStep {
  readonly tenantId: string;
  readonly projectId: string;
  readonly revisionId: string;
  readonly stepId: string;
  readonly stepKey: string;
  readonly stageIndex: number;
  readonly organisationId: string;
}

interface RoundRow extends Record<string, unknown> {
  readonly revision_id: string;
  readonly step_id: string;
  readonly instance_id: string;
  readonly step_key: string;
  readonly stage_index: number;
  readonly status: WorkflowStepStatus;
  readonly organisation_id: string;
  readonly organisation_name: string;
  readonly outcome: string | null;
  readonly code_letter: string | null;
  readonly opened_at: string | null;
  readonly due_at: string | null;
  readonly decided_at: string | null;
  readonly row_version: string;
  readonly candidates: readonly { readonly userId: string; readonly organisationId: string }[];
  readonly submitter_ids: readonly string[];
  readonly submitter_id: string;
  readonly template_key: string;
  readonly template_version: number;
  readonly awaiting_since: string | null;
  readonly clarifications: StepState['clarifications'];
  readonly submitter_organisation_id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly owner_org_id: string;
  readonly discipline_code: string | null;
  readonly location_path: string | null;
}

/** Each question with the answer that followed it: the engine takes no second one before. */
function paired(
  entries: StepState['clarifications'],
  answers: ReadonlyMap<string, string>,
): ReviewStepRecord['clarifications'] {
  return entries.flatMap((entry, index) => {
    if (entry.kind !== 'requested') return [];
    const reply = entries[index + 1];
    return [
      {
        askedAt: entry.at,
        question: entry.text,
        answeredAt: reply?.at ?? null,
        answer: reply === undefined ? null : (answers.get(reply.text) ?? null),
      },
    ];
  });
}

const dateOf = (value: string | null): Date | null => (value === null ? null : new Date(value));

/** A company waits for a revision when one of its steps of it is open. */
export const waitingOnCompany = (revisionId: AnyColumn | SQL, organisationId: string): SQL => sql`
  exists (
    select 1 from submittal_review_steps r
      join workflow_step_all s on s.id = r.workflow_step_id
     where r.submittal_revision_id = ${revisionId}
       and r.organisation_id = ${organisationId}
       and s.status = 'open'
  )`;

/**
 * The review round of a revision. The row kept here names the step and the company it waits for;
 * status, times and outcome are always read from the engine's own row, so they cannot disagree.
 */
export class SubmittalReviewRepository {
  constructor(
    private readonly templates: Pick<TemplateRepository, 'load'> = new TemplateRepository(),
    private readonly standIns: Pick<StepStandIns, 'lending'> = new StepStandIns(),
    private readonly reviewers: Pick<
      SubmittalReviewersRepository,
      'eligible'
    > = new SubmittalReviewersRepository(new ParticipationRepository()),
  ) {}

  async stepOpened(tx: TenantTransaction, step: OpenedReviewStep): Promise<void> {
    const { revisionId, stepId, ...row } = step;
    await tx
      .insert(submittalReviewSteps)
      .values({ ...row, submittalRevisionId: revisionId, workflowStepId: stepId })
      .onConflictDoNothing();
  }

  /** The name of the company the instance keeps for a step, active or not. */
  async companyOfStep(
    tx: TenantTransaction,
    instanceId: string,
    fact: string,
  ): Promise<string | null> {
    const { rows } = await tx.execute<{ name: string }>(sql`
      select o.legal_name_en as name
        from workflow_instance_all i
        join organisations o on o.id = (i.facts_public ->> ${fact})::uuid
       where i.id = ${instanceId}`);
    return rows[0]?.name ?? null;
  }

  /** The letter is kept as it was on the day of the decision. */
  async stepDecided(tx: TenantTransaction, stepId: string, codeLetter: string): Promise<void> {
    const updated = await tx
      .update(submittalReviewSteps)
      .set({ codeLetter })
      .where(sql`${submittalReviewSteps.workflowStepId} = ${stepId}`)
      .returning({ id: submittalReviewSteps.id });
    if (updated.length !== 1) throw new Error(`No review step of a submittal for step ${stepId}.`);
  }

  /** The documents made for decisions on these revisions, with the step each reports, by revision. */
  async sheetsOf(
    tx: TenantTransaction,
    revisions: readonly {
      readonly id: string;
      readonly revisionNo: number;
      readonly state: SubmittalState;
    }[],
  ): Promise<Map<string, ReviewSheetRecord[]>> {
    if (revisions.length === 0) return new Map();
    const rows = await tx
      .select({
        revisionId: grtDocumentRenderJobs.recordId,
        stepId: grtDocumentRenderJobs.causeStepId,
        template: grtDocumentRenderJobs.template,
        /** The uploaded file whose canonical copy the document is drawn on. */
        sourceAttachmentId: sql<
          string | null
        >`coalesce(${grtDocumentJobs.attachmentId}, ${grtConversionJobs.attachmentId})`,
        jobStatus: grtDocumentRenderJobs.status,
        jobId: grtDocumentRenderJobs.id,
        requestedOrgId: grtDocumentRenderJobs.requestedOrgId,
        asksByOrg: grtDocumentRenderJobs.asksByOrg,
        requestedAt: grtDocumentRenderJobs.requestedAt,
        attachmentId: grtDocumentRenderJobs.resultAttachmentId,
        filename: grtAttachments.originalFilename,
        stepKey: submittalReviewSteps.stepKey,
        stageIndex: submittalReviewSteps.stageIndex,
        organisationId: submittalReviewSteps.organisationId,
        organisationName: organisations.legalNameEn,
      })
      .from(grtDocumentRenderJobs)
      .innerJoin(
        submittalReviewSteps,
        eq(submittalReviewSteps.workflowStepId, grtDocumentRenderJobs.causeStepId),
      )
      .innerJoin(organisations, eq(organisations.id, submittalReviewSteps.organisationId))
      .leftJoin(grtAttachments, eq(grtAttachments.id, grtDocumentRenderJobs.resultAttachmentId))
      .leftJoin(
        grtDocumentJobs,
        eq(grtDocumentJobs.resultAttachmentId, grtDocumentRenderJobs.sourceAttachmentId),
      )
      // The stamp of a drawing file is drawn on the PDF made of it.
      .leftJoin(
        grtConversionJobs,
        eq(grtConversionJobs.resultAttachmentId, grtDocumentRenderJobs.sourceAttachmentId),
      )
      .where(
        and(
          eq(grtDocumentRenderJobs.recordType, SUBMITTAL_REVISION_RECORD_TYPE),
          inArray(
            grtDocumentRenderJobs.recordId,
            revisions.map((revision) => revision.id),
          ),
        ),
      )
      .orderBy(grtDocumentRenderJobs.createdAt, grtDocumentRenderJobs.id);
    const byId = new Map(revisions.map((revision) => [revision.id, revision]));
    const rounds = await this.roundsOf(tx, [...new Set(rows.map((row) => row.revisionId))]);
    const sheets = rows.map(({ attachmentId, filename, ...row }) => {
      const revision = byId.get(row.revisionId);
      if (revision === undefined) throw new Error(`Sheet of an unread revision ${row.revisionId}.`);
      return {
        ...row,
        revisionNo: revision.revisionNo,
        revisionState: revision.state,
        round: rounds.get(row.revisionId) ?? [],
        file: attachmentId === null || filename === null ? null : { attachmentId, filename },
      };
    });
    return Map.groupBy(sheets, (sheet) => sheet.revisionId);
  }

  /** The opened steps of each revision's current round, in the order of the chain. */
  async roundsOf(tx: TenantTransaction, revisionIds: readonly string[]) {
    const rounds = new Map<string, ReviewStepRecord[]>();
    if (revisionIds.length === 0) return rounds;
    // The review row of a step inside the originator's company is read by the originator alone
    // (row policy). Others still see that the step was there, from the engine's row; its company is
    // the originator, and it has no code letter.
    const internal = sql.join(
      [...INTERNAL_STEP_KEYS].map((key) => sql`${key}`),
      sql`, `,
    );
    const { rows } = await tx.execute<RoundRow>(sql`
      select v.id as revision_id, s.id as step_id, s.instance_id,
             s.step_key, s.stage_index, s.status, o.id as organisation_id,
             o.legal_name_en as organisation_name, s.outcome, r.code_letter, s.opened_at,
             s.due_at, s.decided_at, s.row_version, s.candidates, i.submitter_ids, i.submitter_id,
             i.template_key, i.template_version, i.submitter_organisation_id,
             g.awaiting_since, coalesce(g.clarifications, '[]'::jsonb) as clarifications,
             v.tenant_id, v.project_id, v.owner_org_id, v.discipline_code, l.path as location_path
        from submittal_revisions v
        left join location_nodes l on l.id = v.location_node_id
         -- A recalled revision is sent again on a new instance, whose cycles start over.
        join workflow_step_all s
          on s.instance_id = v.workflow_instance_id and s.cycle = v.workflow_cycle
        left join submittal_review_steps r
          on r.workflow_step_id = s.id and r.submittal_revision_id = v.id
        join workflow_instance_all i on i.id = s.instance_id
        join organisations o on o.id = coalesce(r.organisation_id, v.owner_org_id)
        -- A submittal's steps are of the granted class; the view of all classes has no questions.
        left join grt_workflow_step g on g.id = s.id
       where v.id in ${revisionIds}
         and (r.id is not null or (s.step_key in (${internal}) and s.opened_at is not null))
       order by s.stage_index, s.step_key`);
    const stepsOf = this.stepReader(tx);
    const answers = await this.answersOf(tx, revisionIds);
    for (const row of rows) {
      const step = await stepsOf(row);
      const round = rounds.get(row.revision_id) ?? [];
      rounds.set(row.revision_id, round);
      round.push({
        stepId: row.step_id,
        instanceId: row.instance_id,
        stepKey: row.step_key,
        stageIndex: row.stage_index,
        status: row.status,
        organisationId: row.organisation_id,
        organisationName: row.organisation_name,
        outcome: row.outcome,
        codeLetter: row.code_letter,
        openedAt: dateOf(row.opened_at),
        dueAt: dateOf(row.due_at),
        decidedAt: dateOf(row.decided_at),
        rowVersion: Number(row.row_version),
        ...(await this.peopleOf(tx, row, step)),
        submitterIds: row.submitter_ids,
        submitterId: row.submitter_id,
        outcomePermissions: stepOutcomePermissions(step),
        signatureRequired: step.signatureRequired,
        signatureMinAcr: step.signatureMinAcr,
        permission: step.permission,
        questionsLeft:
          (step.clarification?.max ?? 0) -
          row.clarifications.filter((entry) => entry.kind === 'requested').length,
        awaitingSince: dateOf(row.awaiting_since),
        submitterOrganisationId: row.submitter_organisation_id,
        clarifications: paired(row.clarifications, answers),
        comment: null,
      });
    }
    return rounds;
  }

  /** The words of the answers given on these revisions, by the id the engine keeps. */
  private async answersOf(
    tx: TenantTransaction,
    revisionIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const rows = await tx
      .select({
        id: submittalClarificationAnswers.id,
        answer: submittalClarificationAnswers.answer,
      })
      .from(submittalClarificationAnswers)
      .where(inArray(submittalClarificationAnswers.submittalRevisionId, [...revisionIds]));
    return new Map(rows.map((row) => [row.id, row.answer]));
  }

  /**
   * The step's people, and for an open step whoever stands in for one of them today, each stand-in
   * with the permissions the person they stand in for still holds: nobody lends what they lost.
   */
  private async peopleOf(
    tx: TenantTransaction,
    row: RoundRow,
    step: StepDefinition,
  ): Promise<Pick<ReviewStepRecord, 'candidateUserIds' | 'standInMay'>> {
    const named = row.candidates.map((candidate) => candidate.userId);
    if (row.status !== 'open') return { candidateUserIds: named };
    const standInMay = await this.standIns.lending(tx, {
      templateKey: row.template_key,
      candidates: row.candidates,
      submitterIds: row.submitter_ids,
      permissions: stepOutcomePermissions(step).values(),
      eligibleNow: (organisationId, permission) =>
        this.reviewers.eligible(tx, {
          tenantId: row.tenant_id,
          projectId: row.project_id,
          organisationId,
          permissions: [permission as Permission],
          record: {
            ownerOrgId: row.owner_org_id,
            disciplineCode: row.discipline_code,
            locationPath: row.location_path,
          },
        }),
    });
    return { candidateUserIds: [...new Set([...named, ...standInMay.keys()])], standInMay };
  }

  /** The step as the template version the instance is pinned to defines it; each version read once. */
  private stepReader(tx: TenantTransaction) {
    const versions = new Map<string, ReadonlyMap<string, StepDefinition>>();
    return async (row: RoundRow): Promise<StepDefinition> => {
      const key = `${row.template_key}@${String(row.template_version)}`;
      let steps = versions.get(key);
      if (steps === undefined) {
        const { definition } = await this.templates.load(
          tx,
          row.template_key,
          row.template_version,
        );
        steps = new Map(flattenSteps(definition).map(({ step }) => [step.key, step]));
        versions.set(key, steps);
      }
      const step = steps.get(row.step_key);
      if (step === undefined) throw new Error(`Step ${row.step_key} is not in template ${key}.`);
      return step;
    };
  }
}
