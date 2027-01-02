/**
 * The reviewer's side of a run: a company may ask only while its own review step is open, and
 * what was found for the review is read only until that step is decided.
 */
import { randomUUID } from 'node:crypto';
import { HINTS_STATEMENT_VERSION } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiBudgetRepository } from '../../../src/modules/assistant/budget/budget.repository.js';
import { AiBudgetService } from '../../../src/modules/assistant/budget/budget.service.js';
import { loadCatalogue } from '../../../src/modules/hints/catalogue/catalogue.js';
import { inventedCorpus } from '../../../src/modules/hints/corpus/invented-corpus.js';
import { HINTS } from '../../../src/modules/hints/hints.feature.js';
import { createFakeReviewAdapter } from '../../../src/modules/hints/review/fake-review.adapter.js';
import {
  HintRunService,
  type HintCaller,
} from '../../../src/modules/hints/runs/hint-run.service.js';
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
    corpus: inventedCorpus(),
    model: createFakeReviewAdapter(),
    budget: new AiBudgetService({ database, repository: new AiBudgetRepository(HINTS), audit }),
    grants: new RecordGrantService(audit),
    outbox: new Outbox(),
  });
});

afterAll(async () => {
  await review.stop();
});

const caller = (who: 'resident' | 'engineer'): HintCaller => ({
  tenantId: IDS.tenantA,
  userId: actors[who].userId,
  orgId: actors[who].organisationId,
  access: () => true,
});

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
    const hintId = randomUUID();
    const clause = inventedCorpus().find(loadCatalogue().checks[0]?.clauseIds[0] ?? '');
    const org = actors.resident.organisationId;
    await fixture.asParty(org, async (tx) => {
      await tx.execute(sql`
        insert into ai_hints (id, tenant_id, project_id, owner_org_id, run_id,
          submittal_revision_id, attachment_id, audience, check_id, category, message,
          confidence, expires_at)
        select ${hintId}, tenant_id, project_id, owner_org_id, id, submittal_revision_id,
          attachment_id, 'reviewer', 'R1-01', 'dimension', 'Check the clear width.', 'high',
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
    const read = () => hints.list(caller('resident'), IDS.projectA1, revisionId);

    await expect(read()).resolves.toHaveLength(1);
    await expect(hints.list(caller('engineer'), IDS.projectA1, revisionId)).resolves.toEqual([]);

    await review.decide('resident', submittalId, 'revise_and_resubmit', 'Add the test report.');
    await expect(read()).resolves.toEqual([]);
  });
});
