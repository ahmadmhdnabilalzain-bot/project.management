/** The due date by the programme: derived at creation, explained when typed, moved by a baseline. */
import { randomUUID } from 'node:crypto';
import { baselineProgrammeLockedV1, type DecisionDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { decisionDueOnBaselineConsumer } from '../../src/modules/client-decisions/due-on-baseline.consumer.js';
import type { Principal } from '@pm/policy';
import { lockBaseline } from '../../src/modules/progress/baseline-lock.js';
import { plannedStartOf } from '../../src/modules/progress/baseline-dates.js';
import { Database } from '../../src/platform/database/database.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import {
  call,
  fixture,
  run,
  startStoryWith,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

const BASE = '/client-decisions';
const WBS = randomUUID();
const WEIGHTS = randomUUID();
/** Beside `/A1`, not under it, though its path begins the same. */
const SIBLING = randomUUID();

const draft = (changes: object = {}) => ({
  titleEn: `Floor finish ${randomUUID()}`,
  category: 'finish_selection',
  responseKind: 'answer',
  lang: 'en',
  addressedOrganisationId: IDS.client,
  description: 'Which one?',
  effectAreas: ['programme'],
  lateEffectText: 'The floor waits.',
  lateEffectLang: 'en',
  wbsNodeId: WBS,
  ...changes,
});

const made = async (changes: object = {}) => {
  const response = await call('manager', 'POST', BASE, { body: draft(changes) });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DecisionDetail>();
};

const read = async (id: string) =>
  (await call('manager', 'GET', `${BASE}/${id}`)).json<DecisionDetail>();

const patch = (decision: DecisionDetail, body: object) =>
  call('manager', 'PATCH', `${BASE}/${decision.id}`, { body, version: decision.rowVersion });

/** A baseline whose one activity starts on `start`, locked as provisioning locks it. */
async function lockedBaseline(versionNo: number, start: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into baseline_programme (id, tenant_id, project_id, kind, version_no, weight_set_id)
     values ($1, $2, $3, $4, $5, $6)`,
    [id, IDS.tenantA, IDS.projectA1, versionNo === 1 ? 'original' : 'revised', versionNo, WEIGHTS],
  );
  await run(
    `insert into baseline_programme_item (tenant_id, project_id, baseline_id, wbs_node_id,
       planned_start, planned_finish, planned_working_days) values ($1, $2, $3, $4, $5, $5, 0)`,
    [IDS.tenantA, IDS.projectA1, id, WBS, start],
  );
  await run(
    `insert into baseline_programme_item (tenant_id, project_id, baseline_id, wbs_node_id,
       planned_start, planned_finish, planned_working_days)
     values ($1, $2, $3, $4, '2099-01-05', '2099-01-05', 0)`,
    [IDS.tenantA, IDS.projectA1, id, SIBLING],
  );
  const provisioning = new Database(fixture.postgres.adminPool, 10_000, {
    requireRestrictedRole: false,
  });
  await provisioning.withScope({ tenantId: IDS.tenantA, projectId: IDS.projectA1 }, (tx) =>
    lockBaseline(tx, { tenantId: IDS.tenantA, baselineId: id, lockedBy: userOf('manager') }),
  );
  return id;
}

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

/** Delivers "a baseline was locked" to the consumer that moves the derived dates. */
async function consume(baselineId: string): Promise<void> {
  const logger = recordingLogger();
  const consumer = decisionDueOnBaselineConsumer({
    database: fixture.database,
    audit: new AuditWriter(),
    logger,
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventType: baselineProgrammeLockedV1.type,
    aggregateType: 'baseline_programme',
    aggregateId: baselineId,
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    actor: { type: 'user', id: userOf('manager') },
    payload: { baseline_id: baselineId, version_no: 2, kind: 'revised' },
  });
  await runConsumerDelivery(
    { database: fixture.database, keys: keys.verifyOnly(), clock: systemClock, logger },
    consumer,
    envelope,
  );
}

beforeAll(async () => {
  await startStoryWith();
  const node = (id: string, parent: string | null, type: string, code: string, path: string) =>
    run(
      `insert into wbs_nodes (id, tenant_id, project_id, parent_id, node_type, code, name_en, path,
         depth, created_by, updated_by) values ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $9)`,
      [
        id,
        IDS.tenantA,
        IDS.projectA1,
        parent,
        type,
        code,
        path,
        parent === null ? 0 : 1,
        userOf('manager'),
      ],
    );
  const root = randomUUID();
  await node(root, null, 'project', 'P', '/P');
  await node(WBS, root, 'activity', 'A1', '/P/A1');
  await node(SIBLING, root, 'activity', 'A10', '/P/A10');
  await run(
    `insert into progress_weight_set (id, tenant_id, project_id, version_no, basis, created_by)
     values ($1, $2, $3, 1, 'equal', $4)`,
    [WEIGHTS, IDS.tenantA, IDS.projectA1, userOf('manager')],
  );
});
afterAll(stopStory);

describe('a due date by the programme', () => {
  it('needs a locked programme that holds the activity', async () => {
    const response = await call('manager', 'POST', BASE, { body: draft() });
    expect(response.json<{ code: string }>().code).toBe('DECISION_NO_PROGRAMME_DATE');
  });

  it('is the planned start less the lead time in working days', async () => {
    const baselineId = await lockedBaseline(1, '2099-03-16'); // a Monday
    const decision = await made({ leadTimeWorkingDays: 5 });
    expect(decision).toMatchObject({
      dueDate: '2099-03-09',
      dueBasis: 'programme_derived',
      dueReasonCode: null,
      activityPlannedStart: '2099-03-16',
      leadTimeWorkingDays: 5,
    });
    const stored = await run('select baseline_id from client_decisions where id = $1', [
      decision.id,
    ]);
    expect(stored.rows[0]).toEqual({ baseline_id: baselineId });

    // A typed date is manual and explained; `null` takes the programme's again.
    expect((await patch(decision, { dueDate: '2099-03-01' })).statusCode).toBe(422);
    const typed = await patch(decision, {
      dueDate: '2099-03-01',
      dueReasonCode: 'agreed_in_meeting',
    });
    expect(typed.json<DecisionDetail>()).toMatchObject({
      dueBasis: 'manual',
      activityPlannedStart: null,
    });
    const back = await patch(typed.json<DecisionDetail>(), { dueDate: null });
    expect(back.json<DecisionDetail>()).toMatchObject({
      dueDate: '2099-03-09',
      dueBasis: 'programme_derived',
    });
  });

  it('tells nothing to a person who may not see the progress of the activity', async () => {
    const stranger: Principal = {
      userId: randomUUID(),
      tenantId: IDS.tenantA,
      orgId: IDS.contractor,
      partyType: 'contractor',
      assignments: [],
    };
    const asked = await fixture.asParty(IDS.contractor, (tx) =>
      plannedStartOf(tx, IDS.projectA1, WBS, stranger),
    );
    expect(asked).toBeNull();
    const platform = await fixture.asParty(IDS.contractor, (tx) =>
      plannedStartOf(tx, IDS.projectA1, WBS),
    );
    expect(platform?.plannedStart).toBe('2099-03-16');
  });

  it('moves with a new baseline, also for the decision that was sent', async () => {
    const derived = await made({ leadTimeWorkingDays: 5 });
    const sent = await call('manager', 'POST', `${BASE}/${derived.id}/submit`, {
      body: {},
      version: derived.rowVersion,
    });
    expect(sent.statusCode, sent.body).toBe(200);
    const manual = await made({ dueDate: '2099-02-02', dueReasonCode: 'agreed_in_meeting' });

    await consume(await lockedBaseline(2, '2099-04-13'));

    expect(await read(derived.id)).toMatchObject({
      dueDate: '2099-04-06',
      activityPlannedStart: '2099-04-13',
    });
    expect((await read(manual.id)).dueDate).toBe('2099-02-02');
    const seen = await call('developer', 'GET', `${BASE}/${derived.id}`);
    expect(seen.json<DecisionDetail>().dueDate).toBe('2099-04-06');
    const history = await call('developer', 'GET', `${BASE}/${derived.id}/updates`);
    expect(history.body).toContain('baseline_revised');
  });
});
