/**
 * The cost of a report (M07-7a, design 04 §3.3, G-24), with real sessions: who records it, who
 * reads the amount, what it does to a close, and that no amount leaves the contract's companies.
 */
import { ncrCostSchema, type NcrDetail } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backdate } from './support/backdate.js';
import {
  act,
  ANSWER,
  closeStage,
  colleague,
  contractorQa,
  database,
  decide,
  developer,
  fields,
  get,
  inspection,
  issued,
  manager,
  ok,
  openStage,
  PROJECT,
  read,
  recordOnly,
  refused,
  resident,
  result,
  rival,
  run,
  secondResident,
  send,
  subcontractorOrg,
  TENANT,
  fixture,
} from './support/ncr-stage.js';
import type { Person } from './support/seats.js';

const AMOUNT = 1_234_567_89;
const ESTIMATE = {
  decision: 'estimated',
  estimatedCostMinor: AMOUNT,
  currency: 'AED',
  reason: 'Rework at AED 1,234,567.89 to be set off.',
};
const NO_CHARGE = { decision: 'none_required', basis: 'accepted_as_is', reason: 'No charge.' };
const NO_CONTRACT = { basis: 'rework_at_own_cost', reason: 'They redo the work.' };

let qaManager: Person;
/** A subcontractor under a subcontract of the main contractor, who is under the main contract. */
let contracted: string;

async function contract(kind: 'main' | 'subcontract', employerOrg: string, performerOrg: string) {
  const id = randomUUID();
  const seat = `(select id from participants where project_id = '${PROJECT}' and organisation_id = $1)`;
  await backdate(
    fixture.adminPool,
    `insert into contract (id, tenant_id, project_id, kind, reference, created_by_participant_id)
     values ('${id}', '${TENANT}', '${PROJECT}', '${kind}', 'C-${id}', ${seat})`,
    [employerOrg],
  );
  for (const [org, role] of [
    [employerOrg, 'employer'],
    [performerOrg, 'contractor'],
  ]) {
    await backdate(
      fixture.adminPool,
      `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
       values ('${TENANT}', '${PROJECT}', '${id}', ${seat}, '${role ?? ''}')`,
      [org],
    );
  }
  return id;
}

async function versionOf(id: string): Promise<number> {
  const { rows } = await run(`select row_version from ncrs where id = $1`, [id]);
  return (rows[0] as { row_version: number }).row_version;
}

const put = async (person: Person, id: string, path: string, body: object, version?: number) =>
  send(person, 'PUT', `/ncrs/${id}/${path}`, body, version ?? (await versionOf(id)));

const costOf = (person: Person, id: string) => get(person, `/ncrs/${id}/cost`);

/** Walks an issued report up to the point where only its close is left. */
async function checked(id: string): Promise<string> {
  await ok(act(manager, id, 'acknowledge'));
  await ok(act(manager, id, 'response', ANSWER));
  await ok(decide(resident, id, 'approved'));
  await ok(act(manager, id, 'rectified', { note: 'Repaired and cured.' }));
  const again = await inspection();
  await ok(act(manager, id, 'reinspection', { inspectionRequestId: again }));
  await result(again, 'approved');
  return id;
}

const onSubcontractor = () => issued({ responsibleOrgId: contracted });

beforeAll(async () => {
  await openStage();
  qaManager = await colleague(manager, 'qa_qc_manager');
  contracted = await recordOnly('domestic_subcontractor');
  await contract('subcontract', manager.organisationId, contracted);
});
afterAll(closeStage);

describe('the cost of a report under a subcontract', () => {
  it('holds the close until the main contractor decides, and shows the amount to nobody else', async () => {
    const id = await checked(await onSubcontractor());
    expect(await read(resident, id)).toMatchObject({
      costState: 'pending_decision',
      hasCost: false,
    });
    await refused(act(secondResident, id, 'close'), 422, 'NCR_BACKCHARGE_DECISION_REQUIRED');

    await refused(put(resident, id, 'cost', ESTIMATE), 403);
    await refused(put(developer, id, 'cost', ESTIMATE), 403);
    await refused(
      put(contractorQa, id, 'no-contract-decision', NO_CONTRACT),
      422,
      'NCR_HAS_CONTRACT',
    );
    await refused(put(contractorQa, id, 'cost', ESTIMATE, 1), 409);
    await refused(send(contractorQa, 'PUT', `/ncrs/${id}/cost`, ESTIMATE), 428);
    const saved = await ok(put(contractorQa, id, 'cost', ESTIMATE));
    expect(saved.body).not.toContain(String(AMOUNT));
    expect(saved.json()).toMatchObject({ costState: 'decided', hasCost: true });

    // A QA/QC engineer may decide but holds no right to read amounts.
    await refused(costOf(contractorQa, id), 404);
    const own = await ok(costOf(qaManager, id));
    expect(ncrCostSchema.strict().parse(own.json())).toMatchObject({
      estimatedCostMinor: AMOUNT,
      currency: 'AED',
    });
    for (const outsider of [resident, developer, rival]) {
      await refused(costOf(outsider, id), 404);
    }
    const seen = await ok(get(resident, `/ncrs/${id}`));
    expect(seen.body + (await ok(get(resident, '/ncrs?limit=100'))).body).not.toMatch(
      /1234567|1,234,567|Minor/,
    );
    // Audit rows, events and stored answers: none of them may hold the amount.
    const traces = await run(
      `select concat(
         (select jsonb_agg(to_jsonb(a) - 'hash' - 'prev_hash') from audit_event a)::text,
         (select jsonb_agg(payload) from outbox_event)::text,
         (select jsonb_agg(to_jsonb(k)) from idempotency_key k)::text) as text`,
    );
    expect((traces.rows[0] as { text: string }).text).not.toMatch(/1234567|1,234,567/);

    await ok(act(secondResident, id, 'close'));
    await refused(put(contractorQa, id, 'cost', NO_CHARGE), 422, 'NCR_NOT_OPEN');
    // Nor by a direct write: the history of who decided ends with the report.
    await expect(
      run(
        `insert into ncr_cost_deciders (tenant_id, project_id, ncr_id, user_id, path, decided_at)
         values ($1, $2, $3, $4, 'contract', now())`,
        [TENANT, PROJECT, id, resident.userId],
      ),
    ).rejects.toThrow('takes no cost decision');
  });

  it('lets the employer replace the decision while the report is open', async () => {
    const id = await onSubcontractor();
    await ok(put(contractorQa, id, 'cost', ESTIMATE));
    const replaced = await ok(put(qaManager, id, 'cost', NO_CHARGE));
    expect(replaced.json()).toMatchObject({ costState: 'decided', hasCost: false });
    expect((await ok(costOf(qaManager, id))).json()).toMatchObject({
      decision: 'none_required',
      estimatedCostMinor: null,
      noChargeBasis: 'accepted_as_is',
    });
  });

  it('has no draft to price, and nobody prices the report they raised', async () => {
    const own = await ok(
      send(contractorQa, 'POST', '/ncrs', fields({ responsibleOrgId: contracted })),
      201,
    );
    const { id } = own.json() as NcrDetail;
    await refused(put(qaManager, id, 'cost', NO_CHARGE), 422, 'NCR_NOT_ISSUED');
    await ok(act(resident, id, 'issue'));
    await refused(put(contractorQa, id, 'cost', NO_CHARGE), 403);
    await ok(put(qaManager, id, 'cost', NO_CHARGE));
  });

  it('is not decided by someone limited to other trades', async () => {
    const mechanical = await colleague(manager, 'qa_qc_engineer');
    await run(
      `update project_member_roles set
         abac_conditions = '{"disciplines":["MECH"],"locations":"all"}' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [mechanical.userId],
    );
    // A second role without limits lets them see the report, not price it.
    await run(
      `insert into project_member_roles
       select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(),
         'role_key', 'project_manager',
         'abac_conditions', '{"disciplines":"all","locations":"all"}'::jsonb))).*
         from project_member_roles r where r.project_member_id in
         (select id from project_members where user_id = $1)`,
      [mechanical.userId],
    );
    const id = await onSubcontractor();
    await refused(put(mechanical, id, 'cost', NO_CHARGE), 403);
  });

  it('bars whoever ever decided the cost from closing', async () => {
    const id = await checked(await onSubcontractor());
    await ok(put(contractorQa, id, 'cost', NO_CHARGE));
    // Only a person in both companies could meet this; the history is written as if they had.
    await run(
      `insert into ncr_cost_deciders (tenant_id, project_id, ncr_id, user_id, path, decided_at)
       values ($1, $2, $3, $4, 'contract', now())`,
      [TENANT, PROJECT, id, secondResident.userId],
    );
    await refused(act(secondResident, id, 'close'), 403);
    await ok(act(await colleague(resident, 'resident_engineer'), id, 'close'));
  });

  it('keeps the amount from a company outside the contract in the database itself', async () => {
    const id = await onSubcontractor();
    await ok(put(contractorQa, id, 'cost', ESTIMATE));
    const readAs = async (organisationId: string) => {
      const { rows } = await run(
        `select id from participants where project_id = $1 and organisation_id = $2`,
        [PROJECT, organisationId],
      );
      const participantId = (rows[0] as { id: string }).id;
      const scope = { tenantId: TENANT, projectId: PROJECT, participantId };
      const found = await database.withScope(scope, (tx) =>
        tx.execute(sql`select ncr_id from ncr_costs where ncr_id = ${id}`),
      );
      return found.rows;
    };
    expect(await readAs(manager.organisationId)).toHaveLength(1);
    expect(await readAs(resident.organisationId)).toHaveLength(0);
    expect(await readAs(developer.organisationId)).toHaveLength(0);
  });
});

describe('the cost of a report on the main contractor', () => {
  it('is the developer’s to decide under the main contract', async () => {
    await contract('main', developer.organisationId, manager.organisationId);
    const id = await issued();
    await refused(put(contractorQa, id, 'cost', NO_CHARGE), 403);
    await ok(put(developer, id, 'cost', ESTIMATE));
    expect((await ok(costOf(manager, id))).statusCode).toBe(200);
    await refused(costOf(resident, id), 404);
  });
});

describe('a subcontractor with no subcontract on file', () => {
  it('needs a recorded decision of whoever appointed it, until a contract appears', async () => {
    const id = await checked(await issued({ responsibleOrgId: subcontractorOrg }));
    await refused(act(secondResident, id, 'close'), 422, 'NCR_BACKCHARGE_DECISION_REQUIRED');
    await refused(put(contractorQa, id, 'cost', ESTIMATE), 422, 'NCR_HAS_NO_CONTRACT');
    await refused(put(developer, id, 'no-contract-decision', NO_CONTRACT), 403);
    await refused(put(resident, id, 'no-contract-decision', NO_CONTRACT), 403);
    await refused(
      put(contractorQa, id, 'no-contract-decision', { ...NO_CONTRACT, reason: 'Saves AED 5.' }),
      422,
      'MONEY_IN_TEXT',
    );
    const saved = await ok(put(contractorQa, id, 'no-contract-decision', NO_CONTRACT));
    expect(saved.json()).toMatchObject({
      costState: 'decided',
      hasCost: false,
      noContractBasis: 'rework_at_own_cost',
    });

    await contract('subcontract', manager.organisationId, subcontractorOrg);
    await refused(act(secondResident, id, 'close'), 422, 'NCR_BACKCHARGE_DECISION_REQUIRED');
    const priced = await ok(put(contractorQa, id, 'cost', NO_CHARGE));
    expect(priced.json()).toMatchObject({ noContractBasis: null, noContractReason: null });
    await ok(act(secondResident, id, 'close'));
  });

  it('is the developer’s to decide for a nominated subcontractor', async () => {
    const nominated = await recordOnly('nominated_subcontractor');
    const id = await issued({ responsibleOrgId: nominated });
    await refused(put(contractorQa, id, 'no-contract-decision', NO_CONTRACT), 403);
    await ok(put(developer, id, 'no-contract-decision', NO_CONTRACT));
  });

  it('asks nothing of a supplier without a contract', async () => {
    const id = await issued({ responsibleOrgId: await recordOnly('supplier') });
    await refused(put(contractorQa, id, 'cost', NO_CHARGE), 422, 'NCR_HAS_NO_CONTRACT');
    await refused(
      put(contractorQa, id, 'no-contract-decision', NO_CONTRACT),
      422,
      'NCR_HAS_NO_CONTRACT',
    );
  });
});
