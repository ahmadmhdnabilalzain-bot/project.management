/**
 * The money wall of variations as signed-in people of each party meet it (L-086, L-090): who reads
 * a price, what everyone else is told, and that nothing else carries the digits.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Person } from './support/seats.js';
import {
  fixture,
  AMOUNT,
  BASE,
  PROJECT,
  TENANT,
  VARIATIONS,
  WALLED_READERS,
  call,
  command,
  database,
  draft,
  logLines,
  mainContract,
  nameOf,
  policyUrl,
  priceBody,
  priceUrl,
  run,
  submitted,
  who,
  useVariationWorld,
} from './support/variation-session.js';

useVariationWorld();

describe('the price', () => {
  let id: string;

  beforeAll(async () => {
    ({ id } = await submitted());
  });

  it('is read by the client’s director and by the raising contractor', async () => {
    for (const person of [who.director, who.finance, who.surveyor, who.manager]) {
      const response = await call(person, 'GET', priceUrl(id));
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toMatchObject({ quotedMinor: AMOUNT, currency: 'AED' });
    }
  });

  it('is refused to every other party, on record, with nothing of it in the answer', async () => {
    const unpriced = await submitted({ timeEffectDaysClaimed: 1 }, AMOUNT);
    const before = await run(
      `select count(*)::int as n from audit_event where action = 'variation.price_refused'`,
    );
    for (const name of WALLED_READERS) {
      const person = who[name];
      for (const url of [
        priceUrl(id),
        priceUrl(unpriced.id),
        priceUrl(id).replace('commercial', 'cost-entries'),
      ]) {
        const response = await call(person, 'GET', url);
        expect(response.statusCode, `${name} ${response.body}`).toBe(403);
        expect(response.json()).toMatchObject({ code: 'CONTRACT_VALUE_NOT_SHOWN' });
        expect(response.body).not.toContain(String(AMOUNT));
      }
      const write = await call(person, 'PUT', priceUrl(id), { body: priceBody(1), version: 1 });
      expect(write.statusCode, `${name} ${write.body}`).toBe(403);
    }
    const after = await run(
      `select count(*)::int as n from audit_event where action = 'variation.price_refused'`,
    );
    const rows = [before.rows[0], after.rows[0]] as { n: number }[];
    expect((rows[1]?.n ?? 0) - (rows[0]?.n ?? 0)).toBeGreaterThanOrEqual(WALLED_READERS.length * 3);
    // Another contractor does not learn that there is a price to refuse.
    for (const url of [priceUrl(id), priceUrl(id).replace('commercial', 'cost-entries')]) {
      const response = await call(who.rival, 'GET', url);
      expect(response.statusCode, response.body).toBe(404);
    }
    const write = await call(who.rival, 'PUT', priceUrl(id), { body: priceBody(1), version: 1 });
    expect(write.statusCode, write.body).toBe(404);
  });

  it('is never entered by the client, and never through another contract’s address', async () => {
    const own = await draft();
    const director = await call(who.director, 'PUT', priceUrl(own.id), { body: priceBody() });
    expect(director.statusCode, director.body).toBe(404);
    const other = await mainContract(who.rival, 'ORD-2');
    expect((await call(who.director, 'GET', priceUrl(id, other))).statusCode).toBe(404);
    expect((await call(who.rival, 'GET', priceUrl(id, other))).statusCode).toBe(404);
  });

  it('is in no row of any table but its own two, and row security gives those to no other', async () => {
    const { rows: tables } = await run(
      `select format('%I.%I', schemaname, tablename) as name from pg_tables
        where schemaname not in ('pg_catalog', 'information_schema')`,
    );
    const holding: string[] = [];
    for (const { name } of tables as { name: string }[]) {
      const { rows } = await run(
        `select 1 from ${name} t where t::text like '%' || $1 || '%' limit 1`,
        [String(AMOUNT)],
      );
      if (rows.length > 0) holding.push(name);
    }
    expect(holding.sort()).toEqual([
      'public.variation_commercial',
      'public.variation_cost_entries',
    ]);
    expect(logLines.join('\n')).not.toContain(String(AMOUNT));

    for (const name of ['certifier', 'costConsultant', 'rival'] as const) {
      const person = who[name];
      const scope = {
        tenantId: TENANT,
        projectId: PROJECT,
        partyOrgId: person.organisationId,
        participantId: person.participantId,
      };
      for (const table of ['variation_commercial', 'variation_cost_entries']) {
        const seen = await database.withScope(scope, (tx) => tx.execute(`select * from ${table}`));
        expect(seen.rows, `${name} ${table}`).toEqual([]);
      }
    }
  });
});

describe('the price after an early warning', () => {
  const ESTIMATE = 111_222_333;
  const WORKING = 444_555_666;
  const warning = { awarenessDate: '2026-12-01', servedOn: '2026-12-02', servedTo: 'both' };
  const figures = (estimatedMinor: number | null, quotedMinor: number | null) => ({
    ...priceBody(quotedMinor),
    estimatedMinor,
    justification: 'Our own working.',
  });
  const save = (id: string, body: object, version?: number) =>
    call(who.surveyor, 'PUT', priceUrl(id), {
      body,
      ...(version === undefined ? {} : { version }),
    });
  const entriesUrl = (id: string) => priceUrl(id).replace('commercial', 'cost-entries');

  async function warned(estimatedMinor: number | null): Promise<string> {
    const { id } = await draft();
    expect((await save(id, figures(estimatedMinor, WORKING))).statusCode).toBe(200);
    const served = await command(who.surveyor, id, 'serve-early-warning', warning);
    expect(served.statusCode, served.body).toBe(200);
    return id;
  }

  it('is the warning’s estimate for the client, and the working figures for the contractor', async () => {
    const id = await warned(ESTIMATE);
    // The contractor goes on working on its price; the client keeps what the warning said.
    expect((await save(id, figures(ESTIMATE + 7, WORKING), 1)).statusCode).toBe(200);
    for (const person of [who.director, who.finance]) {
      const price = await call(person, 'GET', priceUrl(id));
      expect(price.json(), price.body).toMatchObject({
        estimatedMinor: ESTIMATE,
        quotedMinor: null,
        valuationBasis: null,
        justification: '',
      });
      const entries = await call(person, 'GET', entriesUrl(id));
      expect(entries.json()).toMatchObject({
        items: [{ kind: 'estimate', amountMinor: ESTIMATE }],
      });
      for (const body of [price.body, entries.body]) {
        expect(body).not.toContain(String(WORKING));
        expect(body).not.toContain('Our own working');
      }
    }
    const own = await call(who.surveyor, 'GET', priceUrl(id));
    expect(own.json()).toMatchObject({ estimatedMinor: ESTIMATE + 7, quotedMinor: WORKING });

    const sent = await command(who.surveyor, id, 'submit');
    expect(sent.statusCode, sent.body).toBe(200);
    const after = await call(who.director, 'GET', priceUrl(id));
    expect(after.json()).toMatchObject({
      estimatedMinor: ESTIMATE + 7,
      quotedMinor: WORKING,
      justification: 'Our own working.',
    });
  });

  it('gives the client nothing where the warning carried no estimate', async () => {
    const id = await warned(null);
    const price = await call(who.director, 'GET', priceUrl(id));
    expect(price.statusCode, price.body).toBe(404);
    expect(price.body).not.toContain(String(WORKING));
    const entries = await call(who.director, 'GET', entriesUrl(id));
    expect(entries.json()).toEqual({ items: [] });
  });
});

describe('a role limited to a discipline or a location', () => {
  it('is refused every read of the register and of money (RULINGS 14)', async () => {
    const { id } = await submitted();
    const limit = (person: Person, disciplines: string) =>
      run(
        `update project_member_roles set abac_conditions = $2
          where project_member_id = (select id from project_members where user_id = $1)`,
        [person.userId, `{"disciplines": ${disciplines}, "locations": "all"}`],
      );
    for (const person of [who.director, who.manager]) {
      await limit(person, '["architecture"]');
      try {
        for (const url of [
          VARIATIONS,
          `${VARIATIONS}/${id}`,
          priceUrl(id),
          priceUrl(id).replace('commercial', 'cost-entries'),
          policyUrl(),
        ]) {
          const response = await call(person, 'GET', url);
          expect(response.statusCode, `${nameOf(person)} ${url} ${response.body}`).toBe(403);
          expect(response.body).not.toContain(String(AMOUNT));
        }
      } finally {
        await limit(person, '"all"');
      }
    }
  });
});

describe('two first entries of the approval policy', () => {
  it('leave one stored and tell the other it has changed', async () => {
    const other = await mainContract(who.surveyor, 'ORD-RACE');
    const url = `${BASE}/contracts/${other}/approval-policy`;
    const body = {
      currency: 'AED',
      engineerAuthorityMinor: 5,
      ownerReservedCauses: [],
      ownerApprovalAlways: true,
    };
    // Another writer's first entry, not yet committed: the request cannot see it, only meet it.
    const rival = await fixture.adminPool.connect();
    try {
      await rival.query('begin');
      await rival.query(
        `insert into contract_approval_policies
           (tenant_id, project_id, contract_id, currency, set_by_participant_id)
         values ($1, $2, $3, 'AED', $4)`,
        [TENANT, PROJECT, other, who.finance.participantId],
      );
      const answer = call(who.finance, 'PUT', url, { body });
      await expect
        .poll(async () => (await run(`select 1 from pg_locks where not granted`)).rowCount, {
          timeout: 20_000,
        })
        .toBeGreaterThan(0);
      await rival.query('commit');
      const response = await answer;
      expect(response.statusCode, response.body).toBe(409);
    } finally {
      rival.release();
    }
  });
});
