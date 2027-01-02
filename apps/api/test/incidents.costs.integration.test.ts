/**
 * What an incident costs (M08-4a), with real sessions: the two money parties of a contract read and
 * write its entries, everybody else finds nothing, and the incident says only that a cost exists.
 */
import { incidentCostSchema, incidentDetailSchema } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  AMOUNT,
  adviserAsManager,
  contract,
  costs,
  director,
  enablingManager,
  fields,
  listed,
  mainContract,
  manager,
  record,
  recordOnly,
  reported,
  rivalManager,
  scope,
  subContract,
  subcontractor,
  useCostWorld,
} from './support/cost-world.js';
import {
  adviser,
  appDatabase,
  developer,
  get,
  holder,
  refused,
  rival,
  run,
  send,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

useCostWorld();

describe('who reads a cost', () => {
  it('is the two parties of its contract, and the incident only says there is one', async () => {
    const incident = await reported();
    const entry = await record(manager, incident, holder.organisationId);
    expect(entry).toMatchObject({ contractId: mainContract, amountMinor: AMOUNT });

    expect(await listed(director, incident)).toEqual([entry]);
    const seen = await get(adviser, `/incidents/${incident.id}`);
    expect(incidentDetailSchema.parse(seen.json()).hasCost).toBe(true);
    expect(seen.body).not.toContain(String(AMOUNT));

    await refused(get(adviser, costs(incident)), 404);
    // A consultant on the contract, with the right forged, and a company on no contract.
    await refused(get(adviserAsManager, costs(incident)), 404);
    await refused(get(rivalManager, costs(incident)), 404);
    for (const person of [adviserAsManager, rivalManager]) {
      await refused(
        send(person, 'POST', costs(incident), {
          ...fields(),
          bearingOrgId: holder.organisationId,
        }),
        404,
      );
    }
  });

  it('keeps a subcontract from the developer, and one contractor from another', async () => {
    const incident = await reported();
    const ofMain = await record(manager, incident, holder.organisationId);
    // A subcontractor has no login (L-061): it bears costs and reads none.
    const ofSub = await record(manager, incident, subcontractor);
    expect(ofSub.contractId).toBe(subContract);

    expect(await listed(manager, incident)).toHaveLength(2);
    expect(await listed(director, incident)).toEqual([ofMain]);
    // Another contractor, on its own contract with the developer: not its incident.
    await refused(get(enablingManager, costs(incident)), 404);
    await refused(
      send(enablingManager, 'PUT', costs(incident, `/${ofMain.id}`), { withdrawn: true }, 1),
      404,
    );
  });

  it('is nobody else at the database either, whatever the application asks', async () => {
    const incident = await reported();
    await record(manager, incident, holder.organisationId);
    const rows = async (person: Person) => {
      const found = await appDatabase().withScope(scope(person), (tx) =>
        tx.execute(sql`select 1 from incident_costs where incident_id = ${incident.id}`),
      );
      return found.rows.length;
    };
    expect(await rows(developer)).toBe(1);
    expect(await rows(adviser)).toBe(0);
    expect(await rows(rival)).toBe(0);
  });

  it('is never written to the audit trail or the incident as an amount', async () => {
    const incident = await reported();
    await record(manager, incident, holder.organisationId);
    await listed(manager, incident);
    const audit = await run(
      `select count(*)::int as n from audit_event where to_jsonb(audit_event)::text like $1`,
      [`%${String(AMOUNT)}%`],
    );
    expect(audit.rows[0]).toEqual({ n: 0 });
    const kept = await run(`select to_jsonb(incidents)::text as row from incidents where id = $1`, [
      incident.id,
    ]);
    expect((kept.rows[0] as { row: string }).row).not.toContain(String(AMOUNT));
  });
});

describe('which contract a cost is under', () => {
  it('asks for one where there are several, and refuses where there is none of the caller’s', async () => {
    const incident = await reported();
    const post = (person: Person, over: object, bearing: string) =>
      send(person, 'POST', costs(incident), { ...fields(over), bearingOrgId: bearing });
    // A subcontractor has no login (L-061): it bears costs and reads none.
    const other = await recordOnly();
    await refused(post(manager, {}, other), 422, 'INCIDENT_COST_NO_CONTRACT');
    await refused(post(manager, {}, randomUUID()), 422, 'bearingOrgId');

    const first = await contract('subcontract', holder, { participantId: other });
    const second = await contract('subcontract', holder, { participantId: other });
    await refused(post(manager, {}, other), 422, 'INCIDENT_COST_CONTRACT_REQUIRED');
    const chosen = await post(manager, { contractId: second }, other);
    expect(incidentCostSchema.parse(chosen.json()).contractId).toBe(second);
    expect(first).not.toBe(second);
    // A contract of others is no more to the caller than none.
    await refused(
      post(manager, { contractId: mainContract }, other),
      422,
      'INCIDENT_COST_NO_CONTRACT',
    );
  });

  it('takes no day before the incident or after today, and no identity number', async () => {
    const incident = await reported();
    const post = (over: object) =>
      send(manager, 'POST', costs(incident), {
        ...fields(over),
        bearingOrgId: holder.organisationId,
      });
    await refused(post({ incurredOn: '2020-01-01' }), 422, 'incurredOn');
    await refused(post({ incurredOn: '2099-01-01' }), 422, 'incurredOn');
    await refused(post({ note: 'For ID 784-1990-1234567-1.' }), 422, 'PERSONAL_IDENTIFIER_IN_TEXT');
    await refused(post({ amountMinor: 0 }), 400);
  });
});

describe('an entry', () => {
  it('is corrected with its version, withdrawn once, and never deleted', async () => {
    const incident = await reported();
    const entry = await record(manager, incident, holder.organisationId);
    const url = costs(incident, `/${entry.id}`);
    const correction = {
      ...fields({ amountMinor: 500, claimStatus: 'submitted' }),
      claimReference: 'CLM-1',
      withdrawn: false,
    };
    const changed = await send(manager, 'PUT', url, correction, entry.rowVersion);
    expect(incidentCostSchema.parse(changed.json())).toMatchObject({
      amountMinor: 500,
      claimStatus: 'submitted',
      claimReference: 'CLM-1',
    });
    await refused(send(manager, 'PUT', url, correction, entry.rowVersion), 409, 'STALE_VERSION');
    await refused(send(director, 'PUT', url, { withdrawn: true }, 2), 403);

    const withdrawn = await send(manager, 'PUT', url, { withdrawn: true }, 2);
    expect(incidentCostSchema.parse(withdrawn.json()).withdrawnAt).not.toBeNull();
    await refused(send(manager, 'PUT', url, correction, 3), 409, 'INCIDENT_COST_WITHDRAWN');

    await expect(
      appDatabase().withScope(scope(holder), (tx) =>
        tx.execute(sql`delete from incident_costs where id = ${entry.id}`),
      ),
    ).rejects.toThrow();
    for (const forged of ['has_cost = false, live_costs = 0', 'live_costs = 7']) {
      const marked = await reported();
      await record(manager, marked, holder.organisationId);
      await expect(
        run(`update incidents set ${forged} where id = $1`, [marked.id]),
      ).rejects.toThrow(/only a cost entry/);
    }
  });

  it('is not written by a suspended company, which still reads it', async () => {
    const incident = await reported();
    await record(manager, incident, holder.organisationId);
    await run(`update participants set status = 'suspended' where id = $1`, [holder.participantId]);
    try {
      await expect(
        appDatabase().withScope(scope(holder), (tx) =>
          tx.execute(sql`update incident_costs set note = 'x' where incident_id = ${incident.id}`),
        ),
      ).resolves.toMatchObject({ rowCount: 0 });
      const read = await appDatabase().withScope(scope(holder), (tx) =>
        tx.execute(sql`select 1 from incident_costs where incident_id = ${incident.id}`),
      );
      expect(read.rows).toHaveLength(1);
    } finally {
      await run(`update participants set status = 'active' where id = $1`, [holder.participantId]);
    }
  });

  it('needs the right to costs, also in a company on the money side', async () => {
    const incident = await reported();
    // The same company as the manager, in a role that holds the incident and no cost right.
    await refused(get(holder, costs(incident)), 404);
  });

  it('takes no cost for a void incident', async () => {
    const incident = await reported();
    await run(
      `update incidents set status = 'void', void_reason = 'Reported twice.' where id = $1`,
      [incident.id],
    );
    await refused(
      send(manager, 'POST', costs(incident), {
        ...fields({}),
        bearingOrgId: holder.organisationId,
      }),
      409,
    );
  });

  it('is audited when it is read', async () => {
    const incident = await reported();
    await listed(manager, incident);
    const { rows } = await run(
      `select count(*)::int as n from audit_event where to_jsonb(audit_event)::text like $1`,
      [`%incident.costs_viewed%${incident.id}%`],
    );
    expect((rows[0] as { n: number }).n).toBe(1);
  });
});
