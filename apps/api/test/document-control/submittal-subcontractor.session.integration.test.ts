/**
 * Who does the work of a submittal (F-12): the contractor picks a subcontractor it appointed, and
 * nobody but the contractor is told who it is. Real application and sessions.
 */
import type {
  SubmittalDetail,
  SubmittalListResponse,
  SubmittalRevisionDetail,
  SubmittalSubcontractorList,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { appoint } from '../support/appoint.js';
import {
  addRequiredFiles,
  call,
  commanded,
  create,
  decided,
  fixture,
  join,
  type Person,
  read,
  run,
  startStory,
  stopStory,
} from './submittal-story.fixture.js';

const LIST = '/submittal-subcontractors';
/** On the project as a subcontractor, appointed by nobody. */
const UNAPPOINTED = 'c9c9c9c9-c9c9-4c9c-8c9c-c9c9c9c9c9c9';
const NAMED = { subcontractorOrganisationId: IDS.subcontractor };
let name: string;

beforeAll(async () => {
  await startStory();
  await appoint(fixture.postgres.adminPool, IDS.contractor, IDS.subcontractor);
  await join('librarian');
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Unappointed Works', '{domestic_subcontractor}')`,
    [UNAPPOINTED, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'domestic_subcontractor', 'active', 'record_only')`,
    [IDS.tenantA, IDS.projectA1, UNAPPOINTED],
  );
  const { rows } = await run('select legal_name_en as name from organisations where id = $1', [
    IDS.subcontractor,
  ]);
  name = (rows as { name: string }[])[0]?.name ?? '';
}, 300_000);
afterAll(stopStory);

const choices = async (who: Person) => {
  const response = await call(who, 'GET', LIST);
  return {
    status: response.statusCode,
    names: response.statusCode === 200 ? response.json<SubmittalSubcontractorList>().data : [],
  };
};

const told = (record: {
  subcontractorOrganisationId: string | null;
  subcontractorOrganisationName?: string | null;
}) => [record.subcontractorOrganisationId, record.subcontractorOrganisationName ?? null];

describe('the subcontractors a submittal may name', () => {
  it('are those the company itself appointed', async () => {
    for (const who of ['engineer', 'checker', 'manager'] as const) {
      expect((await choices(who)).names, who).toEqual([
        { organisationId: IDS.subcontractor, name },
      ]);
    }
  });

  it('are none for another contractor, which appointed nobody', async () => {
    expect((await choices('stranger')).names).toEqual([]);
  });

  it.each(['resident', 'librarian', 'developer'] as const)(
    'are not listed for the %s',
    async (who) => {
      expect((await choices(who)).status).toBe(403);
    },
  );
});

describe('the subcontractor of a submittal', () => {
  it('is told to the company that submits, and to nobody else', async () => {
    const id = await create(NAMED);
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });

    for (const who of ['engineer', 'manager'] as const) {
      expect(told(await read(who, id)), who).toEqual([IDS.subcontractor, name]);
    }
    for (const who of ['resident', 'developer'] as const) {
      const record = await read(who, id);
      expect(told(record), who).toEqual([null, null]);
      const list = (await call(who, 'GET', '/submittals')).json<SubmittalListResponse>();
      expect(list.data.map(told), who).toEqual(list.data.map(() => [null, null]));
      const revision = await call(who, 'GET', `/submittals/${id}/revisions/${record.revisionId}`);
      expect(revision.statusCode, revision.body).toBe(200);
      expect(revision.json<SubmittalRevisionDetail>().subcontractorOrganisationId).toBeNull();
      expect(revision.body).not.toContain(IDS.subcontractor);
    }
  });

  it('is on no review sheet, which the consultant and the client read', async () => {
    const id = await create(NAMED);
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });
    await decided('resident', id, { outcome: 'approved' });

    const { rows } = await run(
      `select s.content::text as content from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
         join submittal_revisions r on r.id = j.record_id
        where r.submittal_id = $1`,
      [id],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows as { content: string }[]) expect(row.content).not.toContain(name);
  });

  it.each([
    ['a subcontractor nobody appointed', UNAPPOINTED],
    ['the consultant', IDS.consultant],
    ['the client', IDS.client],
    ['a company that is nowhere', 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0'],
  ])('is not %s, on a new draft or a changed one', async (_, subcontractorOrganisationId) => {
    const id = await create();
    const { rowVersion } = await read('engineer', id);
    const answers = [
      await call('engineer', 'POST', '/submittals', {
        body: { kind: 'mas', titleEn: 'Refused', subcontractorOrganisationId },
      }),
      await call('engineer', 'PATCH', `/submittals/${id}`, {
        body: { subcontractorOrganisationId },
        version: rowVersion,
      }),
    ];
    for (const response of answers) {
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    }
  });

  it('is not one that another company appointed', async () => {
    const response = await call('stranger', 'POST', '/submittals', {
      body: { kind: 'mas', titleEn: 'Refused', ...NAMED },
    });
    expect(response.statusCode, response.body).toBe(422);
  });

  it('stays on a draft that holds it after the appointment has gone', async () => {
    const id = await create();
    // Stored before the appointment was required, or appointed and since ended.
    await run(`update submittal_revisions set subcontractor_org_id = $2 where submittal_id = $1`, [
      id,
      UNAPPOINTED,
    ]);
    const { rowVersion } = await read('engineer', id);
    const response = await call('engineer', 'PATCH', `/submittals/${id}`, {
      body: { titleEn: 'Renamed', subcontractorOrganisationId: UNAPPOINTED },
      version: rowVersion,
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(told(response.json<SubmittalDetail>())).toEqual([UNAPPOINTED, 'Unappointed Works']);
  });

  it('is changed and taken off while a draft', async () => {
    const id = await create();
    const change = async (subcontractorOrganisationId: string | null) => {
      const { rowVersion } = await read('engineer', id);
      const response = await call('engineer', 'PATCH', `/submittals/${id}`, {
        body: { subcontractorOrganisationId },
        version: rowVersion,
      });
      expect(response.statusCode, response.body).toBe(200);
      return told(response.json<SubmittalDetail>());
    };

    expect(await change(IDS.subcontractor)).toEqual([IDS.subcontractor, name]);
    expect(await change(null)).toEqual([null, null]);
  });
});
