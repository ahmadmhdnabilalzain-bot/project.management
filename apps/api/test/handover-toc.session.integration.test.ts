/**
 * The taking-over certificate through real sessions: requested by the main contractor, inspected
 * and recommended by the consultant under a signature, certified by whoever the contract form
 * names, and refused while anything still blocks it.
 */
import { randomBytes } from 'node:crypto';
import type { TocDetail, TocList } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  ITEMS,
  list,
  ok,
  read,
  refused,
  run,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import {
  dated,
  decide,
  decided,
  engineer,
  get,
  mainContract,
  nameContractor,
  otherMainContractor,
  TOCS,
  TODAY,
} from './support/handover-toc.js';
import type { Person } from './support/seats.js';

useHandoverProject('director', {
  CRYPTO_KEY_PROVIDER: 'development',
  CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
});

let resident: Person;
/** A second engineer: who recommends does not also certify. */
let certifier: Person;

beforeAll(async () => {
  resident = await engineer();
  certifier = await engineer();
  await mainContract('fidic_red');
}, 120_000);

describe('a taking over', () => {
  let id = '';
  let itemId = '';

  it('is prepared by the main contractor and by nobody else', async () => {
    for (const person of [who.director, who.lead, who.surveyor, who.representative]) {
      await refused(403, 'FORBIDDEN', person, 'POST', TOCS, { body: {} });
    }
    // Another contractor with the role, but not a main one.
    await refused(403, 'FORBIDDEN', who.rival, 'POST', TOCS, { body: {} });
    // A main contractor, but not the one the primary main contract names.
    await refused(403, 'FORBIDDEN', await otherMainContractor(), 'POST', TOCS, { body: {} });
    await refused(404, 'NOT_FOUND', who.stranger, 'GET', TOCS);
    const created = await ok<TocDetail>(201, who.contractor, 'POST', TOCS, {
      body: { conditions: 'The landscaping follows in spring.' },
    });
    id = created.id;
    expect(created).toMatchObject({
      status: 'draft',
      issuer: null,
      actions: ['edit', 'request', 'withdraw'],
    });
    await refused(422, 'TOC_SCOPE_OVERLAP', who.contractor, 'POST', TOCS, { body: {} });
    for (const person of [who.director, who.lead, resident]) {
      expect((await ok<TocList>(200, person, 'GET', TOCS)).data.map((one) => one.id)).toEqual([id]);
      expect((await get(person, id)).actions).toEqual([]);
    }
    // A role without the permission reads nothing of it.
    for (const person of [who.surveyor, who.representative]) {
      await refused(403, 'FORBIDDEN', person, 'GET', TOCS);
    }
    await refused(403, 'FORBIDDEN', who.director, 'POST', `${TOCS}/${id}/requests`);
    await refused(403, 'FORBIDDEN', who.lead, 'POST', `${TOCS}/${id}/withdrawals`);
    await refused(404, 'NOT_FOUND', who.stranger, 'GET', `${TOCS}/${id}`);
  });

  it('is not requested by a company the main contract no longer names', async () => {
    await nameContractor(await otherMainContractor());
    const { actions } = await get(who.contractor, id);
    const requested = await call(who.contractor, 'POST', `${TOCS}/${id}/requests`);
    // With no contractor recorded, any main contractor takes over.
    await nameContractor(null);
    const unnamed = await get(who.contractor, id);
    await nameContractor(who.contractor);

    expect(unnamed.actions).toContain('request');
    expect(actions).toEqual(['edit', 'withdraw']);
    expect(requested.statusCode, requested.body).toBe(403);
    expect((await get(who.contractor, id)).actions).toEqual(['edit', 'request', 'withdraw']);
  });

  it('is refused by name while anything blocks it, and changes nothing', async () => {
    const request = () => call(who.contractor, 'POST', `${TOCS}/${id}/requests`);
    const code = async () => (await request()).json<{ code: string }>().code;
    const attest = (kind: string) =>
      ok(201, who.director, 'POST', `${BASE}/handover-attestations`, {
        body: { kind, reason: 'Checked on site.' },
      });

    expect(await code()).toBe('QUALITY_RECORDS_UNATTESTED');
    await attest('quality_records');
    expect(await code()).toBe('CLOSEOUT_CHECKLIST_EMPTY');
    const item = await ok<{ id: string }>(201, who.contractor, 'POST', ITEMS, {
      body: { category: 'other', titleEn: 'Keys handed over' },
    });
    itemId = item.id;
    const blocked = await request();
    expect(blocked.json()).toMatchObject({
      code: 'CLOSEOUT_ITEMS_OPEN',
      params: { openCount: 1 },
    });
    await run(`update closeout_item set required = false where id = $1`, [itemId]);
    // No required item is left, which the employer has to say is meant.
    expect(await code()).toBe('CLOSEOUT_CHECKLIST_EMPTY');
    await attest('package_not_required');
    expect(await code()).toBe('AUTHORITY_OUTPUTS_UNVERIFIED');
    await attest('authority_outputs');
    expect(await get(who.contractor, id)).toMatchObject({ status: 'draft', roundNo: 0 });
  });

  it('goes to the consultant, who alone may take it on', async () => {
    const requested = await ok<TocDetail>(200, who.contractor, 'POST', `${TOCS}/${id}/requests`);
    expect(requested).toMatchObject({
      status: 'requested',
      issuerKind: 'engineer',
      issuer: { organisationId: who.lead.organisationId },
      roundNo: 1,
      step: null,
      outstanding: [{ recordId: itemId }],
    });
    for (const person of [who.contractor, who.director]) {
      expect((await get(person, id)).step).toBeNull();
    }
    expect((await get(resident, id)).step?.stepKey).toBe('inspect');
  });

  it('is recommended only with a date of completion, under a signature', async () => {
    await decided(resident, id);
    const inspected = await get(resident, id);
    expect(inspected.status).toBe('under_inspection');
    expect(inspected.actions).toEqual(['record_completion']);

    const undated = await decide(resident, id, { signed: true });
    expect(undated.json()).toMatchObject({ code: 'TOC_COMPLETION_DATE_INVALID' });
    const early = await dated(resident, inspected, '2999-01-01');
    expect(early.json()).toMatchObject({
      code: 'TOC_COMPLETION_DATE_INVALID',
      params: { reason: 'future' },
    });
    expect((await dated(who.contractor, inspected, TODAY)).statusCode).toBe(403);
    expect((await dated(who.director, inspected, TODAY)).statusCode).toBe(403);
    expect((await dated(resident, inspected, TODAY)).statusCode).toBe(200);

    const unsigned = await decide(resident, id);
    expect(unsigned.statusCode, unsigned.body).not.toBe(200);
    await decided(resident, id, { signed: true });
    expect(await get(who.director, id)).toMatchObject({
      status: 'recommended',
      completionDate: TODAY,
      outstanding: [{ recordId: itemId, status: 'draft' }],
    });
  });

  it('is certified by the Engineer only while nothing blocks it, and then never changes', async () => {
    // The person who recommended does not also certify.
    expect((await get(resident, id)).step).toBeNull();
    const { rows } = await run<{ id: string }>(
      `select id from workflow_step where status = 'open' and step_key = 'issueEngineer'`,
    );
    const record = await get(resident, id);
    // Nor may they ask to sign it: the platform refuses before anything is shown to sign.
    const own = await call(resident, 'POST', `${BASE}/signatures/challenges`, {
      body: {
        recordType: 'toc',
        recordId: id,
        stepId: rows[0]?.id,
        intentCode: 'approve_record',
        outcome: 'approved',
      },
      version: record.rowVersion,
    });
    expect(own.json(), own.body).toMatchObject({ code: 'SEGREGATION_OF_DUTIES' });
    await run(`update closeout_item set required = true where id = $1`, [itemId]);
    const held = await decide(certifier, id, { signed: true });
    expect(held.json()).toMatchObject({ code: 'CLOSEOUT_ITEMS_OPEN' });
    expect((await get(certifier, id)).status).toBe('recommended');

    await run(`update closeout_item set required = false where id = $1`, [itemId]);
    await decided(certifier, id, { signed: true });
    const certified = await get(who.contractor, id);
    expect(certified).toMatchObject({
      status: 'certified',
      certifiedBy: { organisationId: who.lead.organisationId },
      outstanding: [{ recordId: itemId }],
      actions: [],
    });
    await expect(run(`update toc set conditions = 'x' where id = $1`, [id])).rejects.toThrow(
      'certified or withdrawn',
    );
    await refused(422, 'TOC_SCOPE_OVERLAP', who.contractor, 'POST', TOCS, { body: {} });
    await refused(422, 'TOC_NOT_WITHDRAWABLE', who.contractor, 'POST', `${TOCS}/${id}/withdrawals`);
  });
});

describe('the package after the certificate', () => {
  const make = (body: object) =>
    call(who.contractor, 'POST', ITEMS, {
      body: { category: 'other', titleEn: 'Handed over later', ...body },
    });

  it('takes nothing new that is required, so the meter cannot fall', async () => {
    const required = await make({});
    const generated = await call(who.contractor, 'POST', `${BASE}/closeout-checklist`);
    const optional = await make({ required: false });

    expect(required.json()).toMatchObject({ code: 'CLOSEOUT_WORKS_TAKEN_OVER' });
    expect(generated.json()).toMatchObject({ code: 'CLOSEOUT_WORKS_TAKEN_OVER' });
    expect(optional.statusCode, optional.body).toBe(201);
    const { id, rowVersion } = optional.json<{ id: string; rowVersion: number }>();
    const raised = await call(who.director, 'PATCH', `${ITEMS}/${id}`, {
      body: { required: true },
      version: rowVersion,
    });
    expect(raised.json()).toMatchObject({ code: 'CLOSEOUT_WORKS_TAKEN_OVER' });
    expect(await list(who.contractor)).toMatchObject({ worksTakenOver: true, mayGenerate: false });
  });

  it('does not take back an item that had been set not applicable', async () => {
    const id = (await list(who.director)).data.find((item) => !item.required)?.id ?? '';
    await run(
      `update closeout_item set required = true, status = 'not_applicable',
         not_applicable_reason = 'No lift.' where id = $1`,
      [id],
    );
    const item = await read(who.director, id);
    const restored = await call(who.director, 'PUT', `${ITEMS}/${id}/applicability`, {
      body: { applies: true },
      version: item.rowVersion,
    });

    expect(item.actions).not.toContain('restore');
    expect(restored.json()).toMatchObject({ code: 'CLOSEOUT_WORKS_TAKEN_OVER' });
  });
});
