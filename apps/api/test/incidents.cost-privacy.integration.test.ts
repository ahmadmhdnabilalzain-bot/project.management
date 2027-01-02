/**
 * What a cost gives away to whom (M08-4a): the mark on the incident follows the live entries of
 * every contract, and the note of a medical cost stays with the company that holds the incident.
 */
import { incidentCostListSchema, incidentCostSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  costs,
  director,
  fields,
  listed,
  manager,
  record,
  reported,
  subcontractor,
  useCostWorld,
} from './support/cost-world.js';
import { developer, get, holder, ok, refused, run, send } from './support/permit-world.js';

useCostWorld();

describe('the mark on the incident', () => {
  it('leaves no mark on the incident once the last cost is taken out', async () => {
    const incident = await reported();
    const marked = async () => {
      const found = await run(`select has_cost, live_costs from incidents where id = $1`, [
        incident.id,
      ]);
      return found.rows[0] as { has_cost: boolean; live_costs: number };
    };
    const ofMain = await record(manager, incident, holder.organisationId);
    const ofSub = await record(manager, incident, subcontractor);
    expect(await marked()).toEqual({ has_cost: true, live_costs: 2 });
    // The developer sees no entry of the subcontract, and must not clear the mark for it.
    await refused(
      send(director, 'PUT', costs(incident, `/${ofMain.id}`), { withdrawn: true }, 1),
      403,
    );
    await ok(send(manager, 'PUT', costs(incident, `/${ofMain.id}`), { withdrawn: true }, 1));
    expect(await marked()).toEqual({ has_cost: true, live_costs: 1 });
    await ok(send(manager, 'PUT', costs(incident, `/${ofSub.id}`), { withdrawn: true }, 1));
    expect(await marked()).toEqual({ has_cost: false, live_costs: 0 });
  });
});

describe('a medical cost', () => {
  const NOTE = 'Treatment at the clinic.';
  const medical = { kind: 'medical_treatment_cost', note: NOTE };

  it('keeps its note with the company that holds the incident', async () => {
    const incident = await reported();
    const entry = await record(manager, incident, holder.organisationId, medical);
    expect(entry.note).toBe(NOTE);
    expect(await listed(manager, incident)).toEqual([entry]);

    const seen = await get(director, costs(incident));
    expect(seen.body).not.toContain(NOTE);
    expect(incidentCostListSchema.parse(seen.json()).items).toEqual([{ ...entry, note: null }]);
  });

  it('is written by that company alone', async () => {
    // Reported by the developer here: the contractor is now the other party of the contract.
    const incident = await reported();
    const url = (id: string) => costs(incident, `/${id}`);
    const mine = await record(manager, incident, holder.organisationId, medical);
    const theirs = await record(manager, incident, holder.organisationId);
    await run(`update incidents set owner_org_id = $2 where id = $1`, [
      incident.id,
      developer.organisationId,
    ]);

    await refused(
      send(manager, 'POST', costs(incident), {
        ...fields(medical),
        bearingOrgId: holder.organisationId,
      }),
      403,
    );
    const correction = { ...fields(), claimReference: null, withdrawn: false };
    // Neither turning an entry into a medical one, nor a medical one into something else.
    await refused(send(manager, 'PUT', url(theirs.id), { ...correction, ...medical }, 1), 403);
    await refused(send(manager, 'PUT', url(mine.id), correction, 1), 403);
    // Taking it out writes no note, and answers none.
    const withdrawn = await send(manager, 'PUT', url(mine.id), { withdrawn: true }, 1);
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    expect(incidentCostSchema.parse(withdrawn.json()).note).toBeNull();
  });
});
