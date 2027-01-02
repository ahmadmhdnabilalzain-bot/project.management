/**
 * The draft register of a subcontract's variations, through real sessions: the main contractor
 * records, and to every other party the subcontract has nothing.
 */
import { randomUUID } from 'node:crypto';
import type { SubcontractVariation, SubcontractVariationList } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  contractId,
  database,
  nameOf,
  PROJECT,
  run,
  TENANT,
  useVariationWorld,
  who,
  type Who,
} from './support/variation-session.js';
import { addParty, insertHeader } from './support/contract-fixtures.js';

useVariationWorld();

/** Every other party of the project, the payer and the certifier included. */
const OUTSIDERS: readonly Who[] = [
  'finance',
  'director',
  'representative',
  'certifier',
  'consultantQs',
  'resident',
  'costConsultant',
  'rival',
];
/** Words that occur nowhere else. */
const SENTINEL = 'Ashlar cladding 7654321';

let subcontractId: string;
const url = (contract = subcontractId) => `${BASE}/contracts/${contract}/subcontract-variations`;
const body = {
  titleEn: SENTINEL,
  lang: 'en',
  origin: 'subcontractor_request',
  cause: 'scope_change',
};

beforeAll(async () => {
  const organisationId = randomUUID();
  const participantId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Blockwork Co', array['domestic_subcontractor'])`,
    [organisationId, TENANT],
  );
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $4, 'domestic_subcontractor', 'record_only', 'active')`,
    [participantId, TENANT, PROJECT, organisationId],
  );
  // Made as production makes one: by the employer, in its own scope, header before parties.
  subcontractId = randomUUID();
  const scope = { tenantId: TENANT, projectId: PROJECT, participantId: who.surveyor.participantId };
  await database.withScope(scope, async (tx) => {
    await insertHeader(tx, subcontractId, { kind: 'subcontract', parent: contractId });
    await addParty(tx, subcontractId, who.surveyor.participantId, 'employer');
    await addParty(tx, subcontractId, participantId, 'contractor');
  });
}, 240_000);

async function draft(): Promise<SubcontractVariation> {
  const response = await call(who.surveyor, 'POST', url(), { body });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<SubcontractVariation>();
}

describe('the main contractor', () => {
  it('records_changes_lists_and_withdraws_a_draft', async () => {
    const made = await draft();
    expect(made).toMatchObject({ status: 'draft', rowVersion: 1, contractId: subcontractId });

    const edited = await call(who.surveyor, 'PATCH', `${url()}/${made.id}`, {
      body: { timeEffectDaysClaimed: 5 },
      version: 1,
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.headers['cache-control']).toBe('no-store');

    const stale = await call(who.surveyor, 'PATCH', `${url()}/${made.id}`, {
      body: { timeEffectDaysClaimed: 6 },
      version: 1,
    });
    expect(stale.statusCode).toBe(409);

    const listed = await call(who.surveyor, 'GET', url());
    expect(listed.json<SubcontractVariationList>().items.map((item) => item.id)).toContain(made.id);

    const withdrawn = await call(who.surveyor, 'POST', `${url()}/${made.id}/withdraw`, {
      version: 2,
    });
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    const again = await call(who.surveyor, 'PATCH', `${url()}/${made.id}`, {
      body: { description: 'More.' },
      version: 3,
    });
    expect(again.statusCode).toBe(422);
  });

  it('keeps_a_title', async () => {
    const made = await draft();

    const response = await call(who.surveyor, 'PATCH', `${url()}/${made.id}`, {
      body: { titleEn: null },
      version: 1,
    });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('cannot_record_one_under_its_main_contract', async () => {
    // It is the contractor there, so it is a party, and the kind is what refuses.
    const response = await call(who.surveyor, 'POST', url(contractId), { body });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'VARIATION_CONTRACT_KIND_NOT_SUPPORTED' });
  });
});

describe('every other party', () => {
  it('finds_nothing_to_read_or_write', async () => {
    const { id } = await draft();

    for (const name of OUTSIDERS) {
      const person = who[name];
      const answers = [
        await call(person, 'GET', url()),
        await call(person, 'GET', `${url()}/${id}`),
        await call(person, 'POST', url(), { body }),
        await call(person, 'PATCH', `${url()}/${id}`, { body: { lang: 'ar' }, version: 1 }),
        await call(person, 'POST', `${url()}/${id}/withdraw`, { version: 1 }),
      ];
      for (const answer of answers) {
        // 404 for who holds the permission and is no party; 403 for who does not hold it.
        expect([403, 404], `${nameOf(person)} ${answer.body}`).toContain(answer.statusCode);
        expect(answer.body, nameOf(person)).not.toContain(SENTINEL);
      }
    }
    const { rows } = await run(
      `select status, row_version from subcontract_variations where id = $1`,
      [id],
    );
    expect(rows).toEqual([{ status: 'draft', row_version: 1 }]);
  });

  it('finds_no_trace_in_the_register_of_variations', async () => {
    await draft();

    const register = await call(who.certifier, 'GET', `${BASE}/variations`);

    expect(register.statusCode).toBe(200);
    expect(register.body).not.toContain(SENTINEL);
  });
});

describe('what is written down', () => {
  it('keeps_the_words_out_of_the_log_and_the_events', async () => {
    const { id } = await draft();

    const events = await run(`select payload::text from outbox_event where aggregate_id = $1`, [
      id,
    ]);
    expect(events.rows).toEqual([]);
    const audit = await run(`select action from audit_event where record_id = $1`, [id]);
    expect(audit.rows).toEqual([{ action: 'subcontract_variation.created' }]);
  });
});
