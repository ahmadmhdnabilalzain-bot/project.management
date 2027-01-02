/**
 * The company asked leaves the project before it has answered (M02-9a): the question goes back to
 * the company that asked, to be sent again to someone. Real sessions, real row security.
 */
import type { RfiDetail, RfiListResponse, WorkItemResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RemovalPreview } from '../../src/modules/tenancy/participant-removal.contract.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  BASE,
  call,
  deliver,
  DESIGNER,
  fixture,
  join,
  run,
  startWorld,
  stopWorld,
  type Person,
} from '../support/submittal-world.js';

const addDesigner = () =>
  run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode) values ($1, $2, $3, 'design_subconsultant', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, DESIGNER],
  );

const removeDesigner = () =>
  run(`update participants set status = 'removed' where organisation_id = $1`, [DESIGNER]);

beforeAll(async () => {
  await startWorld();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Leaving Designers', '{design_subconsultant}')`,
    [DESIGNER, IDS.tenantA],
  );
  await addDesigner();
  await join('designer');
  await join('manager');
  await join('lead');
});

/** The database never moves the host mark once set, so the test does with triggers off. */
async function hostedByTheConsultant(): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`update participants set is_host = (organisation_id = $1)`, [
      IDS.consultant,
    ]);
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}

afterAll(stopWorld);

async function read(who: Person, id: string): Promise<RfiDetail> {
  const response = await call(who, 'GET', `${BASE}/rfis/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

async function command(who: Person, id: string, verb: string, body?: object) {
  const { rowVersion } = await read('engineer', id);
  return call(who, 'POST', `${BASE}/rfis/${id}/${verb}`, {
    version: rowVersion,
    ...(body === undefined ? {} : { body }),
  });
}

async function done(who: Person, id: string, verb: string, body?: object): Promise<RfiDetail> {
  const response = await command(who, id, verb, body);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

const returns = () =>
  run(
    `update participants set status = 'active' where organisation_id = $1 and status <> 'active'`,
    [DESIGNER],
  );

/** A request the designer has asked back about, and then left the project. */
async function abandoned(): Promise<string> {
  await returns();
  const response = await call('engineer', 'POST', `${BASE}/rfis`, {
    body: {
      subject: 'Facade bracket',
      question: 'Which bracket?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: DESIGNER,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const { id } = response.json<RfiDetail>();
  await done('engineer', id, 'issue');
  await done('designer', id, 'request-clarification', { body: 'Which floor?', lang: 'en' });
  await removeDesigner();
  await deliver();
  return id;
}

const work = async (who: Person, id: string): Promise<string[]> => {
  const response = await call(who, 'GET', '/api/v1/me/work-items');
  expect(response.statusCode, response.body).toBe(200);
  return response
    .json<{ data: WorkItemResponse[] }>()
    .data.filter((item) => item.record.id === id)
    .map((item) => item.kind);
};

const again = { addressedOrganisationId: IDS.consultant };

describe('a request whose company asked has left', () => {
  it('can no longer be replied to, and says it is to be sent again', async () => {
    const id = await abandoned();

    const reply = await command('engineer', id, 'reply', { body: 'Floor 7.', lang: 'en' });

    expect(reply.statusCode, reply.body).toBe(422);
    expect(reply.json<{ code: string }>().code).toBe('RFI_ADDRESSEE_GONE');
    expect(await read('engineer', id)).toMatchObject({ toBeSentAgain: true, overdue: false });
    expect((await read('manager', id)).actions).toEqual(['void', 'redirect']);
    expect(await work('engineer', id)).toEqual(['rfiResend']);
    const listed = await call('engineer', 'GET', `${BASE}/rfis?filter[waitingOn]=me`);
    expect(listed.json<RfiListResponse>().data.map((rfi) => rfi.id)).toContain(id);
  });

  it('is sent to another company, which answers it', async () => {
    const id = await abandoned();

    const moved = await done('engineer', id, 'redirect', again);

    expect(moved).toMatchObject({
      state: 'open',
      toBeSentAgain: false,
      addressedOrganisationId: IDS.consultant,
      pausedDays: 0,
    });
    expect(await work('engineer', id)).toEqual([]);
    expect((await read('resident', id)).actions).toContain('answer');
    const answered = await done('resident', id, 'answer', { body: 'Type B.', lang: 'en' });
    expect(answered.state).toBe('answered');
  });

  it('is sent only to a company that can answer', async () => {
    const id = await abandoned();

    for (const addressedOrganisationId of [DESIGNER, IDS.contractor, IDS.client]) {
      // The one that left is refused too, while it is away.
      const response = await command('engineer', id, 'redirect', { addressedOrganisationId });
      expect(response.statusCode, addressedOrganisationId).toBe(422);
    }
    expect((await read('engineer', id)).toBeSentAgain).toBe(true);
  });

  it('stays to be sent again when that company comes back, and can go to it again', async () => {
    const id = await abandoned();
    await returns();

    expect(await read('engineer', id)).toMatchObject({ toBeSentAgain: true });
    const moved = await done('engineer', id, 'redirect', { addressedOrganisationId: DESIGNER });

    expect(moved).toMatchObject({ state: 'open', toBeSentAgain: false, pausedDays: 0 });
    const answered = await done('designer', id, 'answer', { body: 'Type B.', lang: 'en' });
    expect(answered.state).toBe('answered');
  });

  it('does the same when it comes back as a reader too', async () => {
    const id = await abandoned();
    await returns();
    // What the activation consumer gives a main consultant that joins.
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(`select pm_grants.grant_record_access('rfi', '${id}', '${DESIGNER}', 'copy')`),
    );

    expect(await read('engineer', id)).toMatchObject({ toBeSentAgain: true });
    await done('engineer', id, 'redirect', { addressedOrganisationId: DESIGNER });

    expect((await read('designer', id)).actions).toContain('answer');
  });

  it('keeps its company while the company asked is there, in the database too', async () => {
    await returns();
    const response = await call('engineer', 'POST', `${BASE}/rfis`, {
      body: {
        subject: 'Still here',
        question: 'Which?',
        lang: 'en',
        disciplineCode: 'ARC',
        addressedOrganisationId: DESIGNER,
      },
    });
    const { id } = response.json<RfiDetail>();
    await done('engineer', id, 'issue');

    const tried = await command('engineer', id, 'redirect', again);

    expect(tried.statusCode, tried.body).toBe(422);
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(`update rfis set addressed_org_id = '${IDS.consultant}' where id = '${id}'`),
      ),
    ).rejects.toMatchObject({ cause: { code: '23514' } });
  });
});

describe('the host, before it removes a company that was asked', () => {
  it('is told how many questions wait for its answer, and nothing of what they ask', async () => {
    // One is from before the company left and came back, as a reader of it: it waits for nobody,
    // and is not counted.
    const old = await abandoned();
    await returns();
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(`select pm_grants.grant_record_access('rfi', '${old}', '${DESIGNER}', 'copy')`),
    );
    const asked = await call('engineer', 'POST', `${BASE}/rfis`, {
      body: {
        subject: 'Parapet height',
        question: 'Which drawing governs?',
        lang: 'en',
        disciplineCode: 'ARC',
        addressedOrganisationId: DESIGNER,
      },
    });
    await done('engineer', asked.json<RfiDetail>().id, 'issue');
    await hostedByTheConsultant();
    const { rows } = await run<{ id: string; waiting: number }>(
      `select p.id, (select count(*)::int from rfis r where r.addressed_org_id = p.organisation_id
          and r.state in ('open', 'clarification_requested')
          and exists (select 1 from record_party_grant g where g.record_type = 'rfi'
            and g.record_id = r.id and g.org_id = r.addressed_org_id
            and g.grant_role = 'addressee')) as waiting
         from participants p where p.organisation_id = $1`,
      [DESIGNER],
    );
    const [designer] = rows;
    expect(designer?.waiting).toBeGreaterThan(0);

    const preview = await call('lead', 'GET', `${BASE}/participants/${designer?.id}/removal`);

    expect(preview.statusCode, preview.body).toBe(200);
    const notice = preview
      .json<RemovalPreview>()
      .notices.find(({ code }) => code === 'RFIS_AWAITING_ANSWER');
    expect(notice?.message).toContain(`${String(designer?.waiting)} request(s)`);
    expect(preview.body).not.toContain('Facade bracket');
  });
});
