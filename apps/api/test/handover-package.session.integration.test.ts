/**
 * The handover package as signed-in people use it: each party's view, who may add, submit and set
 * an item aside, the employer's attestations and the settings. Real application, sessions, tables
 * and row-level security; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type {
  CloseoutItemDetail,
  GenerateCloseoutItemsResult,
  HandoverAttestationList,
  HandoverSettings,
} from '@pm/contracts';
import { type SQL, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  cleanFile,
  fixture,
  itemOf,
  ITEMS,
  list,
  ok,
  PROJECT,
  read,
  refused,
  run,
  subcontractor,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';

useHandoverProject();

describe('the package', () => {
  it('is filled from the standard list by the contractor, once', async () => {
    const url = `${BASE}/closeout-checklist`;

    const first = await ok<GenerateCloseoutItemsResult>(200, who.contractor, 'POST', url);
    const again = await ok<GenerateCloseoutItemsResult>(200, who.contractor, 'POST', url);

    expect(first).toEqual({ created: 8, existing: 0 });
    expect(again).toEqual({ created: 0, existing: 8 });
    const { data: items, mayCreate } = await list(who.contractor);
    expect(mayCreate).toBe(true);
    expect(items).toHaveLength(8);
    expect(items[0]?.ref).toMatch(/^CLO-TWR-\d{4}$/);
    expect(items[0]?.provider.name).toBe('Ironbark');
    expect(items[0]?.reviewer?.name).toBe('Keystone');
    expect(items.every((item) => item.status === 'draft')).toBe(true);
  });

  it('is read by every company, each offered only what it may do', async () => {
    const contractor = await itemOf(who.contractor, 'om_manual');
    const rival = await itemOf(who.rival, 'om_manual');
    const director = await itemOf(who.director, 'om_manual');
    const lead = await itemOf(who.lead, 'om_manual');

    expect(contractor.actions).toEqual([
      'edit',
      'attach',
      'submit',
      'request_waiver',
      'request_due_date',
    ]);
    expect(rival.actions).toEqual([]);
    expect(director.actions).toEqual(['set_not_applicable']);
    expect(lead.actions).toEqual(['edit', 'request_waiver']);
  });

  it('is hidden from a role without it and from another project', async () => {
    await refused(403, 'FORBIDDEN', who.surveyor, 'GET', ITEMS);
    await refused(404, 'NOT_FOUND', who.stranger, 'GET', ITEMS);
    await refused(403, 'FORBIDDEN', who.surveyor, 'POST', `${BASE}/closeout-checklist`);
  });

  it('takes an item a consultant adds for the contractor, naming a subcontractor', async () => {
    const created = await ok<CloseoutItemDetail>(201, who.lead, 'POST', ITEMS, {
      body: {
        category: 'warranty_guarantee',
        titleEn: 'Pump warranty',
        providerOrgId: who.contractor.organisationId,
        namedOrgId: subcontractor,
        dueOn: '2020-01-01',
      },
    });

    expect(created).toMatchObject({
      namedCompany: { name: 'Pumps LLC' },
      overdue: true,
      rowVersion: 1,
    });
  });

  it('refuses a company in a place it cannot hold, and a contractor acting for another', async () => {
    const body = { category: 'keys', titleEn: 'Keys' };

    for (const wrong of [
      { providerOrgId: who.director.organisationId },
      { namedOrgId: who.rival.organisationId },
      { reviewerOrgId: who.contractor.organisationId },
    ]) {
      await refused(400, 'VALIDATION_FAILED', who.lead, 'POST', ITEMS, {
        body: { ...body, ...wrong },
      });
    }
    await refused(403, 'FORBIDDEN', who.rival, 'POST', ITEMS, {
      body: { ...body, providerOrgId: who.contractor.organisationId },
    });
  });

  it('refuses a price in a title (L-049)', async () => {
    const response = await call(who.contractor, 'POST', ITEMS, {
      body: { category: 'other', titleEn: 'Spares worth AED 5,000' },
    });

    expect(response.json<{ code: string }>().code, response.body).toBe('MONEY_IN_TEXT');
  });

  it('changes on the version seen, by the side that may', async () => {
    const item = await itemOf(who.contractor, 'keys');
    const url = `${ITEMS}/${item.id}`;

    await refused(428, 'PRECONDITION_REQUIRED', who.contractor, 'PATCH', url, {
      body: { titleEn: 'All keys' },
    });
    await refused(403, 'FORBIDDEN', who.rival, 'PATCH', url, {
      body: { titleEn: 'x' },
      version: item.rowVersion,
    });
    await refused(403, 'FORBIDDEN', who.contractor, 'PATCH', url, {
      body: { required: false },
      version: item.rowVersion,
    });
    const changed = await ok<CloseoutItemDetail>(200, who.contractor, 'PATCH', url, {
      body: { titleEn: 'All keys' },
      version: item.rowVersion,
    });
    await refused(409, 'STALE_VERSION', who.contractor, 'PATCH', url, {
      body: { titleEn: 'Old' },
      version: item.rowVersion,
    });

    expect(changed).toMatchObject({ titleEn: 'All keys', rowVersion: item.rowVersion + 1 });
  });

  it('is set aside with a reason by the employer only, and restored', async () => {
    const item = await itemOf(who.director, 'training_record');
    const url = `${ITEMS}/${item.id}/applicability`;
    const body = { applies: false, reason: 'No equipment needs training' };

    await refused(403, 'FORBIDDEN', who.contractor, 'PUT', url, {
      body,
      version: item.rowVersion,
    });
    const aside = await ok<CloseoutItemDetail>(200, who.director, 'PUT', url, {
      body,
      version: item.rowVersion,
    });
    const back = await ok<CloseoutItemDetail>(200, who.director, 'PUT', url, {
      body: { applies: true },
      version: aside.rowVersion,
    });

    expect(aside).toMatchObject({ status: 'not_applicable', actions: ['restore'] });
    expect(back).toMatchObject({ status: 'draft', notApplicableReason: null });
    // Only an item that was set aside can be restored.
    await refused(422, 'CLOSEOUT_ITEM_NOT_EDITABLE', who.director, 'PUT', url, {
      body: { applies: true },
      version: back.rowVersion,
    });
  });
});

describe('a submission', () => {
  const submit = (id: string, body: object, person = who.contractor, key?: string) =>
    call(person, 'POST', `${ITEMS}/${id}/rounds`, {
      body,
      ...(key === undefined ? {} : { key }),
    });
  const declared = (attachmentIds: string[]) => ({
    attachmentIds,
    drawingRevisionIds: [],
    priceFreeDeclared: true,
  });

  it('needs a clean file of this item and the statement about prices', async () => {
    const item = await itemOf(who.contractor, 'asset_register');
    const other = await itemOf(who.contractor, 'spare_parts');
    const scanning = await cleanFile(item.id, who.contractor, 'quarantined');
    const foreign = await cleanFile(other.id, who.contractor);
    const own = await cleanFile(item.id, who.contractor);

    for (const ids of [[], [scanning], [foreign], [own, foreign]]) {
      const response = await submit(item.id, declared(ids));
      expect(response.json<{ code: string }>().code, response.body).toBe('CLOSEOUT_FILES_REQUIRED');
    }
    const undeclared = await submit(item.id, { ...declared([own]), priceFreeDeclared: false });
    expect(undeclared.json<{ code: string }>().code).toBe(
      'CLOSEOUT_PRICE_FREE_DECLARATION_REQUIRED',
    );
  });

  it('never drops a named drawing that cannot be linked', async () => {
    const item = await itemOf(who.contractor, 'warranty_guarantee');
    const file = await cleanFile(item.id, who.contractor);

    const response = await submit(item.id, {
      ...declared([file]),
      drawingRevisionIds: [randomUUID()],
    });

    expect(response.json<{ code: string }>().code, response.body).toBe(
      'CLOSEOUT_AS_BUILT_REQUIRED',
    );
  });

  it('is made by the providing company alone, once per key, and then the item is closed to it', async () => {
    const item = await itemOf(who.contractor, 'asset_register');
    const file = await cleanFile(item.id, who.contractor);
    const key = randomUUID();

    for (const person of [who.rival, who.director, who.lead]) {
      expect((await submit(item.id, declared([file]), person)).statusCode).toBe(403);
    }
    const first = await submit(item.id, declared([file]), who.contractor, key);
    const replay = await submit(item.id, declared([file]), who.contractor, key);

    expect(first.statusCode, first.body).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const sent = await read(who.lead, item.id);
    expect(sent).toMatchObject({ status: 'in_review', currentRoundNo: 1 });
    expect(sent.rounds).toHaveLength(1);
    expect(sent.rounds[0]).toMatchObject({
      outcome: 'pending',
      submittedBy: { name: 'Ironbark' },
      files: [{ attachmentId: file, name: 'manual.pdf' }],
    });
    const again = await submit(item.id, declared([file]));
    expect(again.json<{ code: string }>().code).toBe('CLOSEOUT_ITEM_NOT_EDITABLE');
    await refused(
      422,
      'CLOSEOUT_ITEM_NOT_EDITABLE',
      who.contractor,
      'PATCH',
      `${ITEMS}/${item.id}`,
      {
        body: { titleEn: 'Changed' },
        version: sent.rowVersion,
      },
    );
  });

  it('keeps its provider once it has been submitted', async () => {
    const item = await itemOf(who.contractor, 'om_manual');
    // A returned item with one round: the review that returns it comes with the next slice.
    await run(`update closeout_item set status = 'returned', current_round_no = 1 where id = $1`, [
      item.id,
    ]);
    const { rowVersion } = await read(who.lead, item.id);

    await refused(422, 'CLOSEOUT_ITEM_NOT_EDITABLE', who.lead, 'PATCH', `${ITEMS}/${item.id}`, {
      body: { providerOrgId: who.rival.organisationId },
      version: rowVersion,
    });
  });

  it('of as-built drawings needs a published as-built drawing', async () => {
    const item = await itemOf(who.contractor, 'as_built_drawing');
    const file = await cleanFile(item.id, who.contractor);

    for (const body of [
      declared([file]),
      { ...declared([file]), drawingRevisionIds: [randomUUID()] },
    ]) {
      const response = await submit(item.id, body);
      expect(response.json<{ code: string }>().code, response.body).toBe(
        'CLOSEOUT_AS_BUILT_REQUIRED',
      );
    }
  });

  it('keeps its history from being rewritten, even by the application login', async () => {
    const database = fixture.createAppDatabase(1);
    const attempt = (statement: SQL) =>
      database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) => tx.execute(statement));

    for (const statement of [
      sql`update closeout_item_round set note = 'rewritten'`,
      sql`delete from closeout_item_round`,
      sql`delete from closeout_item_round_file`,
      sql`update closeout_item_due_change set to_on = null`,
      sql`delete from closeout_item_due_change`,
      sql`delete from closeout_item`,
    ]) {
      await expect(attempt(statement)).rejects.toMatchObject({ cause: { code: '42501' } });
    }
  });
});

describe('the attestations and settings', () => {
  const attestations = `${BASE}/handover-attestations`;
  const body = { kind: 'authority_outputs', reason: 'Certificates are held on paper' };

  it('are the employer side to make, one of a kind standing, and to take back', async () => {
    for (const person of [who.contractor, who.lead]) {
      await refused(403, 'FORBIDDEN', person, 'POST', attestations, { body });
    }
    const made = await ok<{ id: string }>(201, who.director, 'POST', attestations, { body });
    await refused(422, 'HANDOVER_ATTESTATION_EXISTS', who.director, 'POST', attestations, {
      body,
    });
    const revoke = `${attestations}/${made.id}/revoke`;
    await ok(200, who.director, 'POST', revoke);
    await refused(404, 'NOT_FOUND', who.director, 'POST', revoke);
    await ok(201, who.director, 'POST', attestations, { body });

    const told = await ok<HandoverAttestationList>(200, who.lead, 'GET', attestations);
    expect(told.mayAttest).toBe(false);
    expect(told.items.map((item) => item.revokedAt === null)).toEqual([true, false]);
    expect(told.items[0]?.attestedBy.name).toBe('Cedar Developments');
  });

  it('weigh the meter by defaults until changed, on the version seen', async () => {
    const url = `${BASE}/handover-settings`;
    const next = {
      weightAuthorityBps: 2000,
      weightPackageBps: 5000,
      weightQualityBps: 3000,
      reviewSlaDays: 5,
    };

    const first = await ok<HandoverSettings>(200, who.contractor, 'GET', url);
    await refused(403, 'FORBIDDEN', who.contractor, 'PUT', url, { body: next });
    const changed = await ok<HandoverSettings>(200, who.director, 'PUT', url, { body: next });
    await refused(428, 'PRECONDITION_REQUIRED', who.director, 'PUT', url, { body: next });
    await refused(409, 'STALE_VERSION', who.director, 'PUT', url, { body: next, version: 9 });
    const again = await ok<HandoverSettings>(200, who.director, 'PUT', url, {
      body: { ...next, reviewSlaDays: 9 },
      version: changed.rowVersion,
    });

    expect(first).toMatchObject({ weightPackageBps: 4000, rowVersion: 0 });
    expect(changed).toMatchObject({ weightPackageBps: 5000, rowVersion: 1 });
    expect(again).toMatchObject({ reviewSlaDays: 9, rowVersion: 2 });
  });

  it('leave an audit entry for every change', async () => {
    const { rows } = await run(
      `select distinct action from audit_event
        where action like 'closeout%' or action like 'handover%' order by action`,
    );

    expect((rows as { action: string }[]).map((row) => row.action)).toEqual([
      'closeout_item.created',
      'closeout_item.generated',
      'closeout_item.not_applicable',
      'closeout_item.restored',
      'closeout_item.submitted',
      'closeout_item.updated',
      'handover_attestation.recorded',
      'handover_attestation.revoked',
      'handover_settings.changed',
    ]);
  });
});
