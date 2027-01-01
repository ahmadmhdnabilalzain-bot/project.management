/**
 * The money wall of variations as signed-in people of each party meet it (L-086, L-090): who reads
 * a price, what everyone else is told, and that nothing else carries the digits.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  AMOUNT,
  PROJECT,
  TENANT,
  WALLED,
  call,
  database,
  draft,
  logLines,
  mainContract,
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
    for (const person of [who.director, who.surveyor, who.manager]) {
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
    for (const name of WALLED) {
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
    // The client's finance officer holds no `variation:view`.
    expect((await call(who.finance, 'GET', priceUrl(id))).statusCode).toBe(403);
    const after = await run(
      `select count(*)::int as n from audit_event where action = 'variation.price_refused'`,
    );
    const rows = [before.rows[0], after.rows[0]] as { n: number }[];
    expect((rows[1]?.n ?? 0) - (rows[0]?.n ?? 0)).toBeGreaterThanOrEqual(WALLED.length * 3);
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
