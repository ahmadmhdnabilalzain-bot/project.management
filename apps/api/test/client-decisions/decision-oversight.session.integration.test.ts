/**
 * Who reads a decision once it is sent (design §2.9), each with a real session: the company asked,
 * every developer and PMC company, the lead and the supervision consultant, and the company
 * affected with the main contractor that appointed it. Only the company asked answers.
 * A subcontractor has no sign-in (L-061): what it is affected by goes to who appointed it.
 */
import { randomUUID } from 'node:crypto';
import type { DecisionListResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  fixture,
  joinAs,
  run,
  startStoryWith,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';
import { decisionReadersOnActivationConsumer } from '../../src/modules/client-decisions/readers-on-activation.consumer.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { IDS } from '../grants/grants-fixture.js';
import { appoint } from '../support/appoint.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import {
  createdDecision,
  DECISIONS,
  decisionStep,
  readDecision,
  sentDecision,
  withSignedApprovals,
} from './decision-story.fixture.js';

const OVERSEERS = [
  { name: 'partner', partyType: 'developer', role: 'developer_representative' },
  { name: 'pmc', partyType: 'pmc', role: 'developer_representative' },
  { name: 'supervisor', partyType: 'supervision_consultant', role: 'resident_engineer' },
];

async function company(partyType: string): Promise<string> {
  const accessMode = partyType === 'domestic_subcontractor' ? 'record_only' : 'user';
  const id = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, array[$4])`,
    [id, IDS.tenantA, `Company ${id}`, partyType],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, 'active', $5)`,
    [IDS.tenantA, IDS.projectA1, id, partyType, accessMode],
  );
  return id;
}

/** A subcontractor appointed by the main contractor. */
let appointed: string;

beforeAll(async () => {
  await startStoryWith(withSignedApprovals);
  for (const { name, partyType, role } of OVERSEERS) {
    await joinAs(name, await company(partyType), role);
  }
  appointed = await company('domestic_subcontractor');
  await appoint(fixture.postgres.adminPool, IDS.contractor, appointed);
});
afterAll(stopStory);

const statusOf = async (who: string, id: string) =>
  (await call(who, 'GET', `${DECISIONS}/${id}`)).statusCode;

const listedFor = async (who: string) =>
  (await call(who, 'GET', DECISIONS)).json<DecisionListResponse>().data.map((row) => row.id);

describe('the oversight of a decision that was sent', () => {
  // Raised by the main contractor: nobody here is named on the record.
  let id: string;
  let optionId: string | undefined;

  beforeAll(async () => {
    const decision = await sentDecision('manager');
    id = decision.id;
    optionId = decision.options[0]?.id;
  });

  it.each([
    ['another developer company', 'partner'],
    ['the PMC', 'pmc'],
    ['the lead consultant', 'resident'],
    ['the supervision consultant', 'supervisor'],
  ])('is read, and only read, by %s', async (_party, who) => {
    expect(await readDecision(who, id)).toMatchObject({ status: 'open', actions: [] });
    expect(await listedFor(who)).toContain(id);

    const answer = await decisionStep(who, id, 'answer', { selectedOptionId: optionId });
    const returned = await decisionStep(who, id, 'return', { comment: 'Not mine to say.' });
    const withdrawn = await decisionStep(who, id, 'withdraw', { reason: 'Not mine to say.' });

    for (const refused of [answer, returned, withdrawn]) {
      expect(refused.statusCode, refused.body).toBe(403);
    }
  });

  it('is not there for another contractor', async () => {
    expect(await statusOf('stranger', id)).toBe(404);
    expect(await listedFor('stranger')).not.toContain(id);
  });

  it('is still answered by the company asked once the copies exist', async () => {
    const response = await decisionStep('developer', id, 'answer', { selectedOptionId: optionId });

    expect(response.statusCode, response.body).toBe(200);
  });
});

describe('a decision that affects a subcontractor', () => {
  const copiesOf = async (id: string) => {
    const { rows } = await run(
      `select org_id from record_party_grant
        where record_type = 'client_decision' and record_id = $1 and grant_role = 'copy'`,
      [id],
    );
    return rows.map((row: { org_id: string }) => row.org_id);
  };

  it('goes to the main contractor that appointed it, as it has no sign-in of its own', async () => {
    const { id } = await sentDecision('resident', { affectedOrganisationId: appointed });

    expect(await copiesOf(id)).toContain(IDS.contractor);
    expect(await copiesOf(id)).not.toContain(appointed);
    expect(await readDecision('manager', id)).toMatchObject({ actions: [] });
    expect(await statusOf('stranger', id)).toBe(404);
  });

  it('is not shown to a main contractor that did not appoint it', async () => {
    const other = await company('domestic_subcontractor');
    const { id } = await sentDecision('resident', { affectedOrganisationId: other });

    expect(await statusOf('manager', id)).toBe(404);
  });
});

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

/** Delivers "this company became active" to the consumer that shares the decisions. */
async function activated(organisationId: string): Promise<void> {
  const logger = recordingLogger();
  const consumer = decisionReadersOnActivationConsumer({
    database: fixture.database,
    grants: new RecordGrantService(new AuditWriter()),
    logger,
  });
  const participantId = randomUUID();
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventType: 'participant.activated.v1',
    aggregateType: 'participant',
    aggregateId: participantId,
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    actor: { type: 'user', id: userOf('manager') },
    payload: { participant_id: participantId, organisation_id: organisationId },
  });
  await runConsumerDelivery(
    { database: fixture.database, keys: keys.verifyOnly(), clock: systemClock, logger },
    consumer,
    envelope,
  );
}

async function roleOf(id: string, orgId: string): Promise<string | undefined> {
  const { rows } = await run(
    `select grant_role from record_party_grant where record_id = $1 and org_id = $2`,
    [id, orgId],
  );
  return (rows[0] as { grant_role: string } | undefined)?.grant_role;
}

describe('a company that joins later', () => {
  it.each([
    ['developer', 'copy'],
    ['lead_consultant', 'copy'],
    ['cost_consultant', undefined],
    ['enabling_contractor', undefined],
  ])('%s gets what was sent, and no draft', async (partyType, role) => {
    const { id: open } = await sentDecision('manager');
    const { id: unsent } = await createdDecision('manager');
    const orgId = await company(partyType);

    await activated(orgId);
    await activated(orgId);

    expect(await roleOf(open, orgId)).toBe(role);
    expect(await roleOf(unsent, orgId)).toBeUndefined();
  });
});
