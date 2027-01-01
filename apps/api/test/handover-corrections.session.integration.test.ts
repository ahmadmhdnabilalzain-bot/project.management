/**
 * Corrections after the review of the package: who stands in as reviewer, attestations sent twice,
 * people limited to a discipline, and a list longer than one page. Through real sessions.
 */
import { randomUUID } from 'node:crypto';
import type {
  CloseoutItemDetail,
  CloseoutItemList,
  HandoverAttestation,
  HandoverAttestationList,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  cleanFile,
  ITEMS,
  ok,
  PROJECT,
  refused,
  run,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import { type Person, seatsOn } from './support/seats.js';

useHandoverProject();

const add = (body: object) =>
  ok<CloseoutItemDetail>(201, who.lead, 'POST', ITEMS, {
    body: {
      category: 'other',
      titleEn: 'Manual',
      providerOrgId: who.contractor.organisationId,
      ...body,
    },
  });

const limit = (person: Person, disciplines: readonly string[] | 'all') =>
  run(
    `update project_member_roles set abac_conditions = $2
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, JSON.stringify({ disciplines, locations: 'all' })],
  );

const join = async (partyType: string, name: string, since = new Date()): Promise<string> => {
  const organisationId = await seatsOn(run, TENANT).organisation(name);
  await appoint(organisationId, partyType, 'active', since);
  return organisationId;
};

/** A signed-in engineer of the company, who takes the review when it passes to them. */
async function seatReviewer(organisationId: string): Promise<void> {
  const { rows } = await run<{ id: string }>(
    `select id from participants where project_id = $1 and organisation_id = $2`,
    [PROJECT, organisationId],
  );
  await run(`update organisations set party_types = '{mep_consultant}' where id = $1`, [
    organisationId,
  ]);
  const company = { userId: '', identityId: '', subject: '', organisationId };
  const person = await seatsOn(run, TENANT).colleague(
    PROJECT,
    { ...company, participantId: rows[0]?.id ?? '' },
    'resident_engineer',
  );
  await limit(person, 'all');
}

const appoint = (organisationId: string, partyType: string, status: string, since = new Date()) =>
  run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
       created_at)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [randomUUID(), TENANT, PROJECT, organisationId, partyType, status, since],
  );

const leadIs = (status: 'active' | 'suspended') =>
  run(`update participants set status = $2 where id = $1`, [who.lead.participantId, status]);

const submit = async (item: CloseoutItemDetail) => {
  const file = await cleanFile(item.id, who.contractor);
  return call(who.contractor, 'POST', `${ITEMS}/${item.id}/rounds`, {
    body: { attachmentIds: [file], drawingRevisionIds: [], priceFreeDeclared: true },
  });
};

describe('who reviews when nobody was chosen', () => {
  it('is not a company by a lead appointment it no longer holds', async () => {
    const former = await join('design_subconsultant', 'Former Lead', new Date('2000-01-01'));
    await appoint(former, 'lead_consultant', 'removed', new Date('2000-01-01'));

    expect((await add({})).reviewer?.name).toBe('Keystone');
  });

  it('is never a consultant appointed to neither design nor supervision', async () => {
    const item = await add({});
    await leadIs('suspended');
    const response = await submit(item);
    await leadIs('active');

    // Former Lead still designs a part of it: a consultant, and the only other one.
    expect(response.json(), response.body).toMatchObject({ code: 'CLOSEOUT_NO_REVIEWER' });
  });

  it('may be the MEP consultant, for an item of the services only', async () => {
    await seatReviewer(await join('mep_consultant', 'Services Consultant'));
    const building = await add({ disciplineCode: 'ARC' });
    const services = await add({ disciplineCode: 'MEP' });
    await leadIs('suspended');
    const refusedOne = await submit(building);
    const taken = await submit(services);
    await leadIs('active');

    expect(refusedOne.json(), refusedOne.body).toMatchObject({ code: 'CLOSEOUT_NO_REVIEWER' });
    expect(taken.statusCode, taken.body).toBe(201);
    expect(taken.json<CloseoutItemDetail>().reviewer?.name).toBe('Services Consultant');
  });
});

describe('a person limited to a discipline', () => {
  it('submits and asks to waive an item of that discipline, and no other', async () => {
    const ours = await add({ disciplineCode: 'MEP' });
    const theirs = await add({ disciplineCode: 'ARC' });
    await limit(who.contractor, ['MEP']);

    const waived = await add({ disciplineCode: 'MEP' });
    const asked = await call(who.contractor, 'POST', `${ITEMS}/${waived.id}/waiver-requests`, {
      body: { reason: 'Not supplied.' },
    });
    const taken = await submit(ours);
    const other = await submit(theirs);
    await limit(who.contractor, 'all');

    expect(asked.statusCode, asked.body).toBe(201);
    expect(taken.statusCode, taken.body).toBe(201);
    expect(other.statusCode, other.body).toBe(403);
  });
});

describe('the discipline of an item', () => {
  it('is not moved or cleared by the contractor it judges', async () => {
    const item = await add({ category: 'as_built_drawing', disciplineCode: 'MEP' });
    for (const disciplineCode of ['ARC', null]) {
      const response = await call(who.contractor, 'PATCH', `${ITEMS}/${item.id}`, {
        body: { disciplineCode },
        version: item.rowVersion,
      });
      expect(response.statusCode, response.body).toBe(403);
    }
    // Sending back what stands is no change, and the consultant's side does move it.
    const same = await ok<CloseoutItemDetail>(200, who.contractor, 'PATCH', `${ITEMS}/${item.id}`, {
      body: { disciplineCode: 'MEP' },
      version: item.rowVersion,
    });
    await ok(200, who.lead, 'PATCH', `${ITEMS}/${item.id}`, {
      body: { disciplineCode: 'ARC' },
      version: same.rowVersion,
    });
  });
});

describe('an attestation sent twice', () => {
  const url = `${BASE}/handover-attestations`;
  const body = { kind: 'quality_records', reason: 'Checked on site.' };

  it('is not brought back by a late retry once it was withdrawn', async () => {
    const key = randomUUID();
    const first = await ok<HandoverAttestation>(201, who.director, 'POST', url, { body, key });
    const withdraw = randomUUID();
    const revoke = `${url}/${first.id}/revoke`;
    await ok(200, who.director, 'POST', revoke, { key: withdraw });

    const retried = await ok<HandoverAttestation>(201, who.director, 'POST', url, { body, key });
    await ok(200, who.director, 'POST', revoke, { key: withdraw });

    expect(retried.id).toBe(first.id);
    const { items } = await ok<HandoverAttestationList>(200, who.director, 'GET', url);
    expect(items.map((item) => item.revokedAt !== null)).toEqual([true]);
  });

  it('is not replayed to a person who may no longer make it', async () => {
    const key = randomUUID();
    await ok(201, who.director, 'POST', url, { body, key });
    const role = (roleKey: string) =>
      run(
        `update project_member_roles set role_key = $2
          where project_member_id = (select id from project_members where user_id = $1)`,
        [who.director.userId, roleKey],
      );
    await role('developer_representative');

    const response = await call(who.director, 'POST', url, { body, key });

    await role('project_director');
    expect(response.statusCode, response.body).toBe(403);
  });
});

describe('a package longer than one page', () => {
  it('is read page by page, by reference, with nothing twice and nothing missed', async () => {
    const all = await ok<CloseoutItemList>(200, who.lead, 'GET', `${ITEMS}?limit=200`);
    expect(all.data.length).toBeGreaterThan(3);
    expect(all.page).toEqual({ limit: 200, nextCursor: null });

    const seen: string[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const from: string = cursor === '' ? '' : `&cursor=${cursor}`;
      const page: CloseoutItemList = await ok(200, who.lead, 'GET', `${ITEMS}?limit=3${from}`);
      seen.push(...page.data.map((item) => item.ref));
      cursor = page.page.nextCursor;
    }
    expect(seen).toEqual(all.data.map((item) => item.ref));
  });

  it('refuses a page of no size and a cursor it did not issue', async () => {
    for (const query of ['limit=0', 'limit=201', 'cursor=made-up']) {
      await refused(400, 'VALIDATION_FAILED', who.lead, 'GET', `${ITEMS}?${query}`);
    }
  });
});
