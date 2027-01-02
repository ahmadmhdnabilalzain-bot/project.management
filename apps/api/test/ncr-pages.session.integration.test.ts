/**
 * What the report pages are given (M07-6b), with real sessions: the names behind the ids, the form
 * choices, and the actions offered to each company at each step.
 */
import { ncrChoicesSchema } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  act,
  ANSWER,
  closeStage,
  colleague,
  contractorQa,
  decide,
  developer,
  draft,
  fields,
  get,
  inspection,
  issued,
  manager,
  ok,
  openStage,
  place,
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
} from './support/ncr-stage.js';
import { contract } from './support/ncr-contract.js';
import type { Person } from './support/seats.js';

const choices = async (person: Person) => {
  const response = await ok(get(person, '/ncr-choices'));
  return ncrChoicesSchema.strict().parse(response.json());
};
const actionsOf = async (person: Person, id: string) => (await read(person, id)).actions.sort();

let qaManager: Person;

beforeAll(async () => {
  await openStage();
  qaManager = await colleague(manager, 'qa_qc_manager');
});
afterAll(closeStage);

describe('the form of a report', () => {
  it('offers a writer the places, companies and rejected inspections, and a reader nothing', async () => {
    const source = await inspection();
    await result(source, 'rejected');

    const offered = await choices(resident);
    expect(offered.canCreate).toBe(true);
    expect(offered.locations.map((one) => one.id)).toEqual([place]);
    expect(offered.mainContractors.map((one) => one.id)).toContain(manager.organisationId);
    const companies = new Map(offered.companies.map((one) => [one.id, one.signsIn]));
    expect(companies.get(manager.organisationId)).toBe(true);
    expect(companies.get(subcontractorOrg)).toBe(false);
    expect(companies.has(developer.organisationId)).toBe(false);
    expect(offered.rejectedInspections.map((one) => one.id)).toEqual([source]);

    // Another contractor is not told of an inspection that is not theirs.
    expect((await choices(rival)).rejectedInspections).toEqual([]);
    expect(await choices(developer)).toMatchObject({
      canCreate: false,
      companies: [],
      locations: [],
    });
  });

  it('refuses a rejected material inspection as the source of a report', async () => {
    const source = await inspection();
    await result(source, 'rejected');
    await run(`update inspection_requests set kind = 'material' where id = $1`, [source]);
    await refused(
      send(resident, 'POST', '/ncrs', fields({ sourceKind: 'wir', sourceRequestId: source })),
      422,
      'REFERENCE_INVALID',
    );
  });
});

describe('the page of a report', () => {
  it('names its companies and places, and offers each company only its own steps', async () => {
    const id = await draft(resident, { responsibleOrgId: manager.organisationId });
    const written = await read(resident, id);
    expect(written.location.nameEn).toBe('B1');
    expect(written.responsibleName.nameEn).toBeTruthy();
    expect(written.issuerName.nameEn).toBeTruthy();
    expect(written.respondingName).toBeNull();
    expect(await actionsOf(resident, id)).toEqual(['edit', 'issue']);

    await ok(act(resident, id, 'issue'));
    expect(await actionsOf(resident, id)).toEqual(['void']);

    expect(await actionsOf(manager, id)).toEqual(['acknowledge']);
    expect(await actionsOf(developer, id)).toEqual([]);

    await ok(act(manager, id, 'acknowledge'));
    expect(await actionsOf(manager, id)).toEqual(['respond']);
    await ok(act(manager, id, 'response', ANSWER));
    expect(await actionsOf(manager, id)).toEqual([]);
    expect((await read(resident, id)).openStep).not.toBeNull();
    await ok(decide(resident, id, 'approved'));
    expect(await actionsOf(manager, id)).toEqual(['rectified']);
    await ok(act(manager, id, 'rectified', { note: 'Repaired.' }));

    const before = await read(manager, id);
    expect(before.actions).toEqual(['reinspection']);
    expect(before.reinspectionOptions).toEqual([]);
    const again = await inspection();
    const ready = await read(manager, id);
    expect(ready.reinspectionOptions.map((one) => one.id)).toEqual([again]);
    // Only the company that links one is offered the list.
    expect((await read(resident, id)).reinspectionOptions).toEqual([]);

    await ok(act(manager, id, 'reinspection', { inspectionRequestId: again }));
    const linked = await read(manager, id);
    expect(linked.reinspectionRef).toMatch(/\S/);
    expect(linked.reinspectionOptions.map((one) => one.id)).not.toContain(again);
    expect(await actionsOf(secondResident, id)).toEqual(['close']);
    // Nobody closes their own report (R-54).
    expect(await actionsOf(resident, id)).toEqual([]);
    await result(again, 'approved');
    await ok(act(secondResident, id, 'close'));
    expect(await actionsOf(resident, id)).toEqual(['effectiveness']);
  });

  it('leaves editing a contractor draft to the contractor, and issuing it to the consultant', async () => {
    const id = await draft(contractorQa);
    expect(await actionsOf(contractorQa, id)).toEqual(['edit']);
    expect(await actionsOf(resident, id)).toEqual(['issue']);
  });

  it('offers the cost decision only to whoever may record it', async () => {
    const id = await issued({ responsibleOrgId: subcontractorOrg });
    // No subcontract on file: the contractor that answers appointed a domestic subcontractor.
    expect(await actionsOf(contractorQa, id)).toContain('decideWithoutContract');
    // A project manager holds no right to decide a cost.
    for (const person of [manager, developer, resident, rival]) {
      const seen = await get(person, `/ncrs/${id}`);
      expect(seen.body).not.toContain('decideWithoutContract');
    }

    const nominated = await recordOnly('nominated_subcontractor');
    const other = await issued({ responsibleOrgId: nominated });
    expect(await actionsOf(developer, other)).toContain('decideWithoutContract');
    expect(await actionsOf(contractorQa, other)).not.toContain('decideWithoutContract');
    await ok(
      send(
        developer,
        'PUT',
        `/ncrs/${other}/no-contract-decision`,
        { basis: 'rework_at_own_cost', reason: 'They redo the work.' },
        (await read(developer, other)).rowVersion,
      ),
    );
    // Decided, it can still be replaced while the report is open.
    expect(await actionsOf(developer, other)).toContain('decideWithoutContract');
    expect(await actionsOf(qaManager, other)).not.toContain('decideCost');
  });

  it('offers a charge under a subcontract to its employer alone', async () => {
    const subcontracted = await recordOnly('domestic_subcontractor');
    await contract('subcontract', manager.organisationId, subcontracted);
    const id = await issued({ responsibleOrgId: subcontracted });
    expect(await actionsOf(contractorQa, id)).toContain('decideCost');
    expect(await actionsOf(developer, id)).toEqual([]);
  });
});
