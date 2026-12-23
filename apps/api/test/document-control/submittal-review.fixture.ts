/** The submit fixture, plus the decisions and reads a review needs. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { SubmittalDraftService } from '../../src/modules/document-control/submittals/submittal-draft.service.js';
import { SubmittalRepository } from '../../src/modules/document-control/submittals/submittal.repository.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  actors,
  engine,
  everything,
  fixture,
  startSubmitFixture,
  type Person,
} from './submittal-submit.fixture.js';

export {
  actors,
  addRival,
  draft,
  everything,
  send,
  type Person,
} from './submittal-submit.fixture.js';

const scopeOf = (who: Person) => ({
  tenantId: IDS.tenantA,
  projectId: IDS.projectA1,
  partyOrgId: actors[who].organisationId,
  participantId: actors[who].participantId,
});

const callerOf = (who: Person) => ({
  tenantId: IDS.tenantA,
  userId: actors[who].userId,
  orgId: actors[who].organisationId,
});

export async function startReview() {
  await startSubmitFixture();
  const drafts = new SubmittalDraftService(
    fixture.database,
    new SubmittalRepository(),
    fixture.grants,
    new AuditWriter(),
    { now: () => new Date() },
    { info: () => undefined },
    engine,
  );
  const openStep = async (submittalId: string) => {
    const { rows } = await fixture.postgres.adminPool.query<{
      id: string;
      instance_id: string;
      row_version: string;
    }>(
      `select s.id, s.instance_id, s.row_version from workflow_step_all s
         join workflow_instance_all i on i.id = s.instance_id
        where i.record_id = $1 and s.status = 'open'`,
      [submittalId],
    );
    const [step] = rows;
    if (step === undefined) throw new Error(`No open step on submittal ${submittalId}.`);
    return step;
  };
  return {
    stop: () => fixture.stop(),
    openStep,
    get: (who: Person, submittalId: string) =>
      drafts.get(callerOf(who), IDS.projectA1, everything, submittalId),
    waitingFor: async (who: Person) => {
      const page = await drafts.list(callerOf(who), IDS.projectA1, everything, {
        limit: 100,
        'filter[waitingOn]': 'me',
      });
      return page.items;
    },
    decide: async (
      who: Person,
      submittalId: string,
      outcome: WorkflowDecisionOutcome,
      comment?: string,
    ) => {
      const step = await openStep(submittalId);
      return fixture.database.withScope(scopeOf(who), (tx) =>
        engine.decide(tx, {
          actor: actors[who],
          instanceId: step.instance_id,
          stepId: step.id,
          outcome,
          expectedStepRowVersion: Number(step.row_version),
          ...(comment === undefined ? {} : { comment }),
        }),
      );
    },
    rewriteSteps: (submittalId: string) =>
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(sql`
          update submittal_review_steps set organisation_id = ${IDS.contractor}
           where submittal_revision_id in
             (select id from submittal_revisions where submittal_id = ${submittalId})
             and organisation_id <> ${IDS.contractor}
          returning ${randomUUID()}::text`),
      ),
  };
}
