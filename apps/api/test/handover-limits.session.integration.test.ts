/**
 * The edges of the package, through real sessions: people limited to a discipline or a place, what
 * a contractor may not decide about its own evidence, and companies that are gone or suspended.
 */
import { randomUUID } from 'node:crypto';
import type { CloseoutItemDetail, HandoverSettings } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  cleanFile,
  ITEMS,
  list,
  ok,
  PROJECT,
  read,
  refused,
  run,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import { type Person, seatsOn } from './support/seats.js';

useHandoverProject();

const people = {} as Record<'mepEngineer' | 'blockEngineer' | 'mepLead', Person>;
let secondConsultant: string;

/** A signed-in person of the company, who may review. */
async function seatReviewer(organisationId: string): Promise<void> {
  const { rows } = await run<{ id: string }>(
    `select id from participants where project_id = $1 and organisation_id = $2`,
    [PROJECT, organisationId],
  );
  await run(`update organisations set party_types = '{supervision_consultant}' where id = $1`, [
    organisationId,
  ]);
  const companyOnly = { userId: '', identityId: '', subject: '' };
  const person = await seatsOn(run, TENANT).colleague(
    PROJECT,
    { ...companyOnly, organisationId, participantId: rows[0]?.id ?? '' },
    'resident_engineer',
  );
  await limit(person, { disciplines: 'all', locations: 'all' });
}

const limit = (person: Person, conditions: object) =>
  run(
    `update project_member_roles set abac_conditions = $2
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, JSON.stringify(conditions)],
  );

const join = async (partyType: string, name: string): Promise<string> => {
  const organisationId = await seatsOn(run, TENANT).organisation(name);
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, $4, $5, 'active')`,
    [randomUUID(), TENANT, PROJECT, organisationId, partyType],
  );
  return organisationId;
};

const standing = (person: Person, status: 'active' | 'suspended' | 'removed') =>
  run(`update participants set status = $2 where id = $1`, [person.participantId, status]);

const add = (person: Person, body: object) =>
  ok<CloseoutItemDetail>(201, person, 'POST', ITEMS, {
    body: {
      category: 'other',
      titleEn: 'Manual',
      providerOrgId: who.contractor.organisationId,
      ...body,
    },
  });

const change = (person: Person, item: CloseoutItemDetail, body: object) =>
  call(person, 'PATCH', `${ITEMS}/${item.id}`, { body, version: item.rowVersion });

const codeOf = (response: Awaited<ReturnType<typeof call>>) =>
  response.json<{ code: string }>().code;

beforeAll(async () => {
  const seats = seatsOn(run, TENANT);
  people.mepEngineer = await seats.colleague(PROJECT, who.lead, 'resident_engineer');
  people.blockEngineer = await seats.colleague(PROJECT, who.lead, 'resident_engineer');
  people.mepLead = await seats.colleague(PROJECT, who.lead, 'lead_consultant_design_manager');
  await limit(people.mepEngineer, { disciplines: ['MEP'], locations: 'all' });
  const block = randomUUID();
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'BLKA', 'Block A', '/BLKA', 0, $4, $4)`,
    [block, TENANT, PROJECT, who.lead.userId],
  );
  await limit(people.blockEngineer, { disciplines: 'all', locations: [block] });
  await limit(people.mepLead, { disciplines: ['MEP'], locations: 'all' });
  secondConsultant = await join('supervision_consultant', 'Second Consultant');
});

describe('a person limited to a discipline or a place', () => {
  it('reads the whole package, its settings and attestations', async () => {
    const ours = await add(who.lead, { disciplineCode: 'MEP' });
    const theirs = await add(who.lead, { disciplineCode: 'ARC' });
    const file = await cleanFile(theirs.id, who.contractor);

    for (const person of [people.mepEngineer, people.blockEngineer, people.mepLead]) {
      expect((await list(person)).items.map((item) => item.id)).toEqual(
        expect.arrayContaining([ours.id, theirs.id]),
      );
      await read(person, theirs.id);
      await ok(200, person, 'GET', `${BASE}/handover-settings`);
      await ok(200, person, 'GET', `${BASE}/handover-attestations`);
      await ok(200, person, 'GET', `${BASE}/attachments/${file}`);
    }
  });

  it('writes an item of its own discipline only', async () => {
    const ours = await add(people.mepLead, { disciplineCode: 'MEP' });
    const theirs = await add(who.lead, { disciplineCode: 'ARC' });
    const unmarked = await add(who.lead, {});

    expect(ours.actions).toEqual(['edit', 'request_waiver']);
    expect((await read(people.mepLead, theirs.id)).actions).toEqual([]);
    expect((await change(people.mepLead, ours, { titleEn: 'Pumps' })).statusCode).toBe(200);
    for (const item of [theirs, unmarked]) {
      expect((await change(people.mepLead, item, { titleEn: 'Pumps' })).statusCode).toBe(403);
    }
    // Nor may it move one of its own into a discipline it does not hold.
    const moved = await read(people.mepLead, ours.id);
    expect((await change(people.mepLead, moved, { disciplineCode: 'ARC' })).statusCode).toBe(403);
    for (const disciplineCode of ['ARC', undefined]) {
      await refused(403, 'FORBIDDEN', people.mepLead, 'POST', ITEMS, {
        body: {
          category: 'other',
          titleEn: 'Manual',
          disciplineCode,
          providerOrgId: who.contractor.organisationId,
        },
      });
    }
  });
});

describe('what a contractor does not decide', () => {
  it('is who reviews its evidence', async () => {
    const item = await add(who.contractor, { reviewerOrgId: who.lead.organisationId });

    await refused(403, 'FORBIDDEN', who.contractor, 'POST', ITEMS, {
      body: { category: 'other', titleEn: 'Keys', reviewerOrgId: secondConsultant },
    });
    for (const reviewerOrgId of [secondConsultant, null]) {
      expect((await change(who.contractor, item, { reviewerOrgId })).statusCode).toBe(403);
    }
    // Sending back what is stored changes nothing, and the consultant's side does change it.
    expect(
      (await change(who.contractor, item, { reviewerOrgId: who.lead.organisationId })).statusCode,
    ).toBe(200);
    const seen = await read(who.lead, item.id);
    expect((await change(who.lead, seen, { reviewerOrgId: secondConsultant })).statusCode).toBe(
      200,
    );
  });

  it('is the due date of an item it adds itself', async () => {
    await refused(403, 'FORBIDDEN', who.contractor, 'POST', ITEMS, {
      body: { category: 'other', titleEn: 'Keys', dueOn: '2027-03-01' },
    });
  });

  it('is to move its own due date, which the history records when the reviewer moves it', async () => {
    const item = await add(who.lead, { dueOn: '2027-03-01' });

    for (const dueOn of ['2027-06-01', null]) {
      expect((await change(who.contractor, item, { dueOn })).statusCode).toBe(403);
    }
    expect((await change(who.contractor, item, { dueOn: '2027-03-01' })).statusCode).toBe(200);
    const seen = await read(who.lead, item.id);
    expect((await change(who.lead, seen, { dueOn: '2027-04-01' })).statusCode).toBe(200);

    const { dueChanges } = await read(who.contractor, item.id);
    expect(dueChanges).toMatchObject([
      { from: '2027-03-01', to: '2027-04-01', changedBy: { name: 'Keystone' } },
    ]);
  });
});

describe('a company that is suspended or gone', () => {
  const submitting = async (item: CloseoutItemDetail) => {
    const file = await cleanFile(item.id, who.contractor);
    return call(who.contractor, 'POST', `${ITEMS}/${item.id}/rounds`, {
      body: { attachmentIds: [file], drawingRevisionIds: [], priceFreeDeclared: true },
    });
  };

  const consultants = (status: 'active' | 'suspended') =>
    Promise.all([
      standing(who.lead, status),
      run(`update participants set status = $2 where organisation_id = $1`, [
        secondConsultant,
        status,
      ]),
    ]);

  it('refuses a submission while nobody of the stand-in can review', async () => {
    const item = await add(who.lead, {});
    await standing(who.lead, 'suspended');

    const response = await submitting(item);

    await standing(who.lead, 'active');
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json<{ code: string }>().code).toBe('CLOSEOUT_NO_REVIEWER');
    expect((await read(who.contractor, item.id)).status).toBe('draft');
  });

  it('passes the review to the one other consultant, when there is just one', async () => {
    await seatReviewer(secondConsultant);

    const item = await add(who.lead, {});
    await standing(who.lead, 'suspended');

    const response = await submitting(item);

    await standing(who.lead, 'active');
    expect(response.statusCode, response.body).toBe(201);
    expect(response.json<CloseoutItemDetail>().reviewer?.name).toBe('Second Consultant');
  });

  it('says who has to choose when there is none or more than one, and the host can', async () => {
    const item = await add(who.lead, {});
    await consultants('suspended');
    const none = await submitting(item);
    await consultants('active');

    const third = await join('supervision_consultant', 'Third Consultant');
    await standing(who.lead, 'suspended');
    const two = await submitting(item);
    const seen = await read(who.director, item.id);
    const chosen = await change(who.director, seen, { reviewerOrgId: third });
    await standing(who.lead, 'active');
    await run(`update participants set status = 'removed' where organisation_id = $1`, [third]);

    for (const response of [none, two]) {
      expect(codeOf(response), response.body).toBe('CLOSEOUT_NO_REVIEWER');
      expect(response.json<{ detail: string }>().detail).toContain('the host');
    }
    expect(chosen.statusCode, chosen.body).toBe(200);
  });

  it('never goes to a company of the contractor side, whatever else it holds', async () => {
    const item = await add(who.lead, {});
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, $4, 'supervision_consultant', 'active')`,
      [randomUUID(), TENANT, PROJECT, who.contractor.organisationId],
    );
    await consultants('suspended');
    const response = await submitting(item);
    const chosen = await change(who.director, item, {
      reviewerOrgId: who.contractor.organisationId,
    });
    await consultants('active');
    await run(
      `update participants set status = 'removed'
        where organisation_id = $1 and party_type = 'supervision_consultant'`,
      [who.contractor.organisationId],
    );

    expect(codeOf(response), response.body).toBe('CLOSEOUT_NO_REVIEWER');
    expect(chosen.statusCode, chosen.body).toBe(400);
  });

  it('is no reason for the host to change a reviewer that still stands', async () => {
    const item = await add(who.lead, {});

    const response = await change(who.director, item, { reviewerOrgId: secondConsultant });

    expect(response.statusCode, response.body).toBe(403);
  });

  it('leaves no main contractor to provide the standard list', async () => {
    await standing(who.contractor, 'removed');

    const response = await call(who.lead, 'POST', `${BASE}/closeout-checklist`);

    await standing(who.contractor, 'active');
    expect(codeOf(response), response.body).toBe('CLOSEOUT_NO_CONTRACTOR');
  });

  it.each(['suspended', 'removed'] as const)('is not given an item while %s', async (status) => {
    await standing(who.rival, status);

    const response = await call(who.lead, 'POST', ITEMS, {
      body: { category: 'other', titleEn: 'x', providerOrgId: who.rival.organisationId },
    });

    await standing(who.rival, 'active');
    expect(response.statusCode, response.body).toBe(400);
  });

  it('hands its item on only through the host, and only once it has left', async () => {
    const item = await add(who.lead, {});
    // A returned item with one round: the review that returns it comes with the next slice.
    await run(`update closeout_item set status = 'returned', current_round_no = 1 where id = $1`, [
      item.id,
    ]);
    const returned = await read(who.director, item.id);
    const handOn = { providerOrgId: who.rival.organisationId };

    expect((await change(who.director, returned, handOn)).statusCode).toBe(403);
    await standing(who.contractor, 'suspended');
    expect((await change(who.director, returned, handOn)).statusCode).toBe(403);
    await standing(who.contractor, 'removed');
    const byConsultant = await change(who.lead, returned, handOn);
    const withMore = await change(who.director, returned, { ...handOn, titleEn: 'Mine now' });
    const moved = await change(who.director, returned, handOn);
    await standing(who.contractor, 'active');

    expect(codeOf(byConsultant), byConsultant.body).toBe('CLOSEOUT_ITEM_NOT_EDITABLE');
    expect(withMore.statusCode, withMore.body).toBe(403);
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json<CloseoutItemDetail>().provider.name).toBe('Rival');
  });
});

describe('the settings', () => {
  it('are changed by the host alone, whoever else holds the permission', async () => {
    const url = `${BASE}/handover-settings`;
    const body = {
      weightAuthorityBps: 2000,
      weightPackageBps: 5000,
      weightQualityBps: 3000,
      reviewSlaDays: 5,
    };

    // The lead consultant's role holds `closeout:admin`.
    await refused(403, 'FORBIDDEN', who.lead, 'PUT', url, { body });
    const changed = await ok<HandoverSettings>(200, who.director, 'PUT', url, { body });

    expect(changed.rowVersion).toBe(1);
  });
});
