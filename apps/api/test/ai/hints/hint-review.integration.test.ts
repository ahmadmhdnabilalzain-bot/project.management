/**
 * The reviewer's side of a run: a company may ask only while its own review step is open, and
 * what was found for the review is read only until that step is decided.
 */
import { randomUUID } from 'node:crypto';
import { HINTS_STATEMENT_VERSION } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HintActionService } from '../../../src/modules/hints/actions/hint-action.service.js';
import { MarkupRepository } from '../../../src/modules/document-control/markup/markup.repository.js';
import { MarkupService } from '../../../src/modules/document-control/markup/markup.service.js';
import { SubmittalReviewRepository } from '../../../src/modules/document-control/submittals/submittal-review.repository.js';
import type { SubmittalAccess } from '../../../src/modules/document-control/submittals/submittal.model.js';
import { HintReader } from '../../../src/modules/hints/runs/hint-reading.js';
import { systemClock } from '../../../src/platform/events/clock.js';
import { IdempotencyService } from '../../../src/platform/idempotency/index.js';
import { PostgresIdempotencyStore } from '../../../src/platform/idempotency/idempotency.store.js';
import { MoneyGuard } from '../../../src/platform/money-guard/index.js';
import { AiBudgetRepository } from '../../../src/modules/assistant/budget/budget.repository.js';
import { AiBudgetService } from '../../../src/modules/assistant/budget/budget.service.js';
import { loadCatalogue } from '../../../src/modules/hints/catalogue/catalogue.js';
import { inventedCorpus } from '../../../src/modules/hints/corpus/invented-corpus.js';
import { HINTS } from '../../../src/modules/hints/hints.feature.js';
import { NO_STOPS } from '../../../src/modules/hints/monitoring/stops.js';
import { createFakeReviewAdapter } from '../../../src/modules/hints/review/fake-review.adapter.js';
import type { HintCaller } from '../../../src/modules/hints/runs/hint-reading.js';
import { HintRunService } from '../../../src/modules/hints/runs/hint-run.service.js';
import { TemplateRepository } from '../../../src/modules/platform/workflow/index.js';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../../src/modules/document-control/submittals/domain/review-chain.js';
import { AuditWriter } from '../../../src/platform/audit/audit-writer.js';
import { Outbox } from '../../../src/platform/events/outbox.js';
import { RecordGrantService } from '../../../src/platform/grants/record-grant.service.js';
import {
  actors,
  draft,
  send,
  startReview,
} from '../../document-control/submittal-review.fixture.js';
import { fixture, users } from '../../document-control/submittal-submit.fixture.js';
import { IDS } from '../../grants/grants-fixture.js';

let review: Awaited<ReturnType<typeof startReview>>;
let hints: HintRunService;
let actions: HintActionService;

const admin = (text: string, values: unknown[] = []) =>
  fixture.postgres.adminPool.query(text, values);

beforeAll(async () => {
  review = await startReview();
  // The tenant's own chain without a signature: signing has its own tests.
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      definition: SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
      publishedBy: users.engineer,
    }),
  );
  await admin(
    `insert into ai_feature_settings (tenant_id, feature, enabled, statement_version,
       monthly_budget_micro_usd, accepted_by, accepted_at)
     values ($1, 'hints', true, $2, 50000000, gen_random_uuid(), now())`,
    [IDS.tenantA, HINTS_STATEMENT_VERSION],
  );
  await admin(
    `insert into ai_project_feature_settings (tenant_id, project_id, feature, enabled,
       guest_terms_confirmed_at) values ($1, $2, 'hints', true, now())`,
    [IDS.tenantA, IDS.projectA1],
  );
  const audit = new AuditWriter();
  const database = fixture.database;
  hints = new HintRunService({
    database,
    audit,
    logger: { info: () => undefined },
    catalogue: loadCatalogue(),
    sector: 'commercial',
    stops: NO_STOPS,
    corpus: inventedCorpus(),
    model: createFakeReviewAdapter(),
    budget: new AiBudgetService({ database, repository: new AiBudgetRepository(HINTS), audit }),
    grants: new RecordGrantService(audit),
    outbox: new Outbox(),
  });
  const quiet = { info: () => undefined, warn: () => undefined };
  const idempotency = new IdempotencyService(database, quiet, new PostgresIdempotencyStore());
  actions = new HintActionService({
    reader: new HintReader({
      database,
      sector: 'commercial',
      stops: NO_STOPS,
      corpus: inventedCorpus(),
      model: createFakeReviewAdapter(),
    }),
    comments: new MarkupService({
      database,
      repository: new MarkupRepository(),
      reviews: new SubmittalReviewRepository(),
      idempotency,
      moneyGuard: new MoneyGuard({ warn: () => undefined }),
      audit,
      clock: systemClock,
    }),
    idempotency,
    audit,
  });
});

afterAll(async () => {
  await review.stop();
});

/** Stands in for the worker: one hint on a run, with its clause and its company's grant. */
async function plant(runId: string, audience: 'uploader' | 'reviewer'): Promise<string> {
  const hintId = randomUUID();
  const clause = inventedCorpus().find(loadCatalogue().checks[0]?.clauseIds[0] ?? '');
  const org = actors.resident.organisationId;
  await fixture.asParty(org, async (tx) => {
    await tx.execute(sql`
      insert into ai_hints (id, tenant_id, project_id, owner_org_id, run_id,
        submittal_revision_id, attachment_id, audience, check_id, category, message,
        confidence, expires_at)
      select ${hintId}, tenant_id, project_id, owner_org_id, id, submittal_revision_id,
        attachment_id, ${audience}, 'R1-01', 'dimension', 'Check the clear width.', 'high',
        now() + interval '1 day'
        from ai_hint_runs where id = ${runId}`);
    await tx.execute(
      sql`select pm_grants.grant_record_access('ai_hint', ${hintId}::uuid, ${org}::uuid, 'originator')`,
    );
    await tx.execute(sql`
      insert into ai_hint_clause_refs (id, tenant_id, project_id, hint_id, clause_id, code_id,
        edition, clause_number, corpus_version)
      values (${randomUUID()}, ${IDS.tenantA}, ${IDS.projectA1}, ${hintId},
        ${clause?.clauseId}, ${clause?.codeId}, ${clause?.edition}, ${clause?.number},
        ${inventedCorpus().version})`);
  });
  return hintId;
}

const caller = (who: 'resident' | 'engineer'): HintCaller => ({
  tenantId: IDS.tenantA,
  userId: actors[who].userId,
  orgId: actors[who].organisationId,
  access: () => true,
});

/** The permissions themselves have their own tests: here only the open step decides. */
const mayAll: SubmittalAccess = {
  mayView: () => true,
  mayCreate: () => true,
  mayEdit: () => true,
  maySubmit: () => true,
  mayClose: () => true,
  mayDecide: () => true,
};

describe('the hints of a reviewer', () => {
  it('are asked for and read only while the company has a step open', async () => {
    const { submittalId, revisionId } = await draft();
    await send(submittalId);

    // The contractor still checks: the consultant's step is not open yet.
    await expect(
      hints.request(caller('resident'), IDS.projectA1, revisionId, 'review'),
    ).rejects.toThrow();
    await review.decide('checker', submittalId, 'approved');
    const asked = await hints.request(caller('resident'), IDS.projectA1, revisionId, 'review');
    expect(asked.map((run) => run.status)).toEqual(['queued', 'queued']);

    // Stand in for the worker: one hint of the consultant's run, made for the review.
    const runId = asked[0]?.id ?? '';
    const org = actors.resident.organisationId;
    const hintId = await plant(runId, 'reviewer');
    const read = () => hints.list(caller('resident'), IDS.projectA1, revisionId);

    await expect(read()).resolves.toHaveLength(1);
    await expect(hints.list(caller('engineer'), IDS.projectA1, revisionId)).resolves.toEqual([]);

    // A reviewer answers with a comment or sets it aside: only a sender marks a hint dealt with.
    await expect(
      actions.address(caller('resident'), IDS.projectA1, hintId, 1),
    ).rejects.toMatchObject({ code: 'AI_HINT_NOT_ACTIONABLE' });

    // What one person said about a hint is not shown to a colleague as their own.
    await actions.feedback(caller('resident'), IDS.projectA1, hintId, { verdict: 'useful' });
    const colleague = { ...caller('resident'), userId: randomUUID() };
    await expect(hints.list(colleague, IDS.projectA1, revisionId)).resolves.toMatchObject([
      { myVerdict: null },
    ]);

    const adopt = (version: number, body: string, id = hintId) =>
      actions.adopt(
        { ...caller('resident'), submittals: mayAll },
        IDS.projectA1,
        id,
        version,
        `adopt-${randomUUID()}`,
        { body, lang: 'en' },
      );

    // An amount is refused as in any typed comment, and the hint stays as it was.
    await expect(adopt(1, 'Correct it, it adds AED 450.')).rejects.toMatchObject({
      code: 'MONEY_IN_TEXT',
    });
    const [waiting] = await read();
    expect(waiting).toMatchObject({ status: 'shown', rowVersion: 1 });

    const done = await adopt(1, 'Show the clear width on the plan.');
    expect(done.response.body).toMatchObject({ hint: { status: 'adopted', rowVersion: 2 } });
    const { rows } = await admin(
      `select body, source, ai_hint_ref, owner_org_id from review_comment_drafts`,
    );
    expect(rows).toEqual([
      {
        body: 'Show the clear width on the plan.',
        source: 'ai_hint_copied',
        ai_hint_ref: hintId,
        owner_org_id: org,
      },
    ]);
    await expect(adopt(2, 'Once more.')).rejects.toMatchObject({
      code: 'AI_HINT_NOT_ACTIONABLE',
    });

    // A sender's hint is never a review comment, even for someone who holds the permission.
    const senders = await plant(runId, 'uploader');
    await expect(adopt(1, 'Seen.', senders)).rejects.toMatchObject({
      code: 'AI_HINT_NOT_ACTIONABLE',
    });

    await review.decide('resident', submittalId, 'revise_and_resubmit', 'Add the test report.');
    const sealed = await admin(`select source, ai_hint_ref from review_comments`);
    expect(sealed.rows).toEqual([{ source: 'ai_hint_copied', ai_hint_ref: hintId }]);
    // The step is decided: what was found for it is gone, and cannot be acted on either.
    await expect(read()).resolves.toMatchObject([{ id: senders }]);
    await expect(
      actions.feedback(caller('resident'), IDS.projectA1, hintId, { verdict: 'wrong' }),
    ).rejects.toThrow();
  });
});
