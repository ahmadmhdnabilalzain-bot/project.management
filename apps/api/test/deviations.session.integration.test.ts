/**
 * The deviation register through real sessions: who raises what, who reads it, and that the cost
 * effect is answered to the two contracting parties alone (L-086, L-090).
 */
import { randomUUID } from 'node:crypto';
import type { DeviationDetail, DeviationList } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { seatsOn, type Person } from './support/seats.js';
import {
  AMOUNT,
  BASE,
  call,
  contractId,
  logLines,
  nameOf,
  PROJECT,
  run,
  TENANT,
  useVariationWorld,
  WALLED,
  who,
} from './support/variation-session.js';

const DEVIATIONS = `${BASE}/deviations`;

useVariationWorld();

/** The project manager of a contractor that is on the project and not on the contract. */
let otherManager: Person;

beforeAll(async () => {
  otherManager = await seatsOn(run, TENANT).colleague(PROJECT, who.rival, 'project_manager');
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [otherManager.userId],
  );
});

const body = (extra: object = {}) => ({
  contractId,
  sourceKind: 'substitution_request',
  titleEn: 'Porcelain tile of another maker',
  lang: 'en',
  category: 'material_substitution',
  severity: 'minor',
  ...extra,
});

const costUrl = (id: string) => `${BASE}/contracts/${contractId}/deviations/${id}/commercial`;
const costBody = {
  currency: 'AED',
  costImpactMinor: -AMOUNT,
  contractorShareMinor: null,
  notes: 'Cheaper tile.',
};

/** The contractor's project manager raises and prices; its quantity surveyor only reads. */
async function raise(extra: object = {}): Promise<DeviationDetail> {
  const response = await call(who.manager, 'POST', DEVIATIONS, { body: body(extra) });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DeviationDetail>();
}

describe('raising a deviation', () => {
  it('is open to the contractor and read by every party', async () => {
    const { id, status, hasCost } = await raise();
    expect({ status, hasCost }).toEqual({ status: 'raised', hasCost: false });
    for (const name of [...WALLED, 'director', 'finance'] as const) {
      const response = await call(who[name], 'GET', `${DEVIATIONS}/${id}`);
      expect(response.statusCode, `${name} ${response.body}`).toBe(200);
    }
    const list = await call(who.consultantQs, 'GET', `${DEVIATIONS}?status=raised`);
    expect(list.json<DeviationList>().items.map((item) => item.id)).toContain(id);
  });

  it('limits the owner’s side to a mismatch with a sample, found at a named place', async () => {
    for (const person of [who.director, who.representative]) {
      const other = await call(person, 'POST', DEVIATIONS, { body: body() });
      expect(other.statusCode, `${nameOf(person)} ${other.body}`).toBe(403);
      const nowhere = await call(person, 'POST', DEVIATIONS, {
        body: body({ sourceKind: 'sample_mismatch' }),
      });
      expect(nowhere.json(), nowhere.body).toMatchObject({ code: 'DEVIATION_LOCATION_REQUIRED' });
    }
  });

  it('is refused to a main contractor that is not on the contract, a sample mismatch aside', async () => {
    for (const sourceKind of ['substitution_request', 'value_engineering', 'technical_query']) {
      const response = await call(otherManager, 'POST', DEVIATIONS, {
        body: body({ sourceKind }),
      });
      expect(response.statusCode, `${sourceKind} ${response.body}`).toBe(403);
    }
  });

  it('takes no price in its trade code, which every party reads', async () => {
    const priced = await call(who.manager, 'POST', DEVIATIONS, {
      body: body({ disciplineCode: 'AED4000' }),
    });
    expect(priced.json(), priced.body).toMatchObject({ code: 'MONEY_IN_TEXT' });
  });

  it('refuses a price in its words, an amount field and a source a module reports', async () => {
    const priced = await call(who.manager, 'POST', DEVIATIONS, {
      body: body({ description: 'Saves AED 4,000' }),
    });
    expect(priced.json(), priced.body).toMatchObject({ code: 'MONEY_IN_TEXT' });
    for (const extra of [{ amountMinor: 1 }, { sourceKind: 'submittal_review' }]) {
      const response = await call(who.manager, 'POST', DEVIATIONS, { body: body(extra) });
      expect(response.statusCode, response.body).toBe(400);
    }
  });
});

describe('ending a deviation', () => {
  it('lets the raiser alone change and withdraw its finding', async () => {
    const { id, rowVersion } = await raise();
    const edit = { body: { titleEn: 'Another title' }, version: rowVersion };
    for (const person of [who.consultantQs, who.director, who.rival, who.surveyor]) {
      const response = await call(person, 'PATCH', `${DEVIATIONS}/${id}`, edit);
      expect(response.statusCode, nameOf(person)).toBe(403);
    }
    const edited = await call(who.manager, 'PATCH', `${DEVIATIONS}/${id}`, edit);
    expect(edited.statusCode, edited.body).toBe(200);
    const withdrawn = await call(who.manager, 'POST', `${DEVIATIONS}/${id}/withdraw`, {
      body: { reason: 'Raised in error.' },
      version: edited.json<DeviationDetail>().rowVersion,
    });
    expect(withdrawn.json(), withdrawn.body).toMatchObject({ status: 'withdrawn', actions: [] });
  });

  it('lets the consultant on the contract mark a duplicate, and no contractor', async () => {
    const { id, rowVersion } = await raise();
    const duplicate = { body: { reason: 'Already recorded.' }, version: rowVersion };
    for (const person of [who.manager, who.rival, who.director, who.consultantQs]) {
      const response = await call(person, 'POST', `${DEVIATIONS}/${id}/supersede`, duplicate);
      expect(response.statusCode, nameOf(person)).toBe(403);
    }
    const done = await call(who.resident, 'POST', `${DEVIATIONS}/${id}/supersede`, duplicate);
    expect(done.json(), done.body).toMatchObject({ status: 'superseded' });
  });
});

describe('the reason a deviation ends', () => {
  it('takes no price, withdrawn or marked a duplicate', async () => {
    const { id, rowVersion } = await raise();
    for (const [person, action] of [
      [who.manager, 'withdraw'],
      [who.certifier, 'supersede'],
    ] as const) {
      const response = await call(person, 'POST', `${DEVIATIONS}/${id}/${action}`, {
        body: { reason: 'Priced at AED 4,000 elsewhere' },
        version: rowVersion,
      });
      expect(response.statusCode, `${action} ${response.body}`).toBe(422);
      expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    }
  });
});

describe('the cost effect', () => {
  it('is answered to the two contracting parties, and to nobody else', async () => {
    const { id } = await raise();
    const set = await call(who.manager, 'PUT', costUrl(id), { body: costBody });
    expect(set.statusCode, set.body).toBe(200);
    for (const person of [who.manager, who.surveyor, who.finance, who.director]) {
      const response = await call(person, 'GET', costUrl(id));
      expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(200);
      expect(response.json()).toMatchObject({ costImpactMinor: -AMOUNT });
    }
    for (const name of [...WALLED, 'resident'] as const) {
      for (const method of ['GET', 'PUT'] as const) {
        const response = await call(who[name], method, costUrl(id), { body: costBody });
        expect(response.statusCode, `${method} ${name}`).toBe(403);
        expect(response.body).not.toContain(String(AMOUNT));
      }
    }
  });

  it('shows on the register as a flag, and its amount nowhere else', async () => {
    const { id } = await raise();
    await call(who.manager, 'PUT', costUrl(id), { body: costBody });
    for (const url of [`${DEVIATIONS}/${id}`, DEVIATIONS]) {
      const response = await call(who.consultantQs, 'GET', url);
      expect(response.body).toContain('"hasCost":true');
      expect(response.body).not.toContain(String(AMOUNT));
    }
    const audit = await run(
      `select to_jsonb(e)::text as text from audit_event e where record_id = $1`,
      [id],
    );
    expect(audit.rows.length).toBeGreaterThan(1);
    expect(JSON.stringify(audit.rows)).not.toContain(String(AMOUNT));
    expect(logLines.join('\n')).not.toContain(String(AMOUNT));
  });

  it('is not taken once the deviation has ended', async () => {
    const { id, rowVersion } = await raise();
    const ended = await call(who.manager, 'POST', `${DEVIATIONS}/${id}/withdraw`, {
      body: { reason: 'Raised in error.' },
      version: rowVersion,
    });
    expect(ended.statusCode, ended.body).toBe(200);
    const late = await call(who.manager, 'PUT', costUrl(id), { body: costBody });
    expect(late.statusCode, late.body).toBe(422);
    expect(late.json()).toMatchObject({ code: 'DEVIATION_ALREADY_DECIDED' });
  });

  it('answers 404 under another contract and for a record that does not exist', async () => {
    const { id } = await raise();
    const elsewhere = costUrl(id).replace(contractId, randomUUID());
    expect((await call(who.surveyor, 'GET', elsewhere)).statusCode).toBe(404);
    expect((await call(who.surveyor, 'GET', costUrl(randomUUID()))).statusCode).toBe(404);
  });
});
