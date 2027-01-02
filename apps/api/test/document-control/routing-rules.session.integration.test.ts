/** Which consultant reviews a discipline (design 02 §2.13.3), in real sessions. */
import type { ProblemDetails, RoutingRules } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { IDS } from '../grants/grants-fixture.js';
import {
  addRequiredFiles,
  call,
  command,
  commanded,
  create,
  decided,
  fixture,
  join,
  openStep,
  type Person,
  read,
  run,
  startStory,
  stopStory,
} from './submittal-story.fixture.js';
import { answers, draft, seedActivity } from './submittal-hse.fixture.js';

const MEP = 'c7c7c7c7-c7c7-4c7c-8c7c-c7c7c7c7c7c7';
const PATH = '/review-routing-rules';

beforeAll(async () => {
  await startStory();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'MEP consultant', '{mep_consultant}')`,
    [MEP, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'mep_consultant', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, MEP],
  );
  await join('librarian');
  await join('mepResident');
  await join('hse');
  await seedActivity();
}, 300_000);
afterAll(stopStory);

const save = (who: Person, disciplineCode: string, consultantOrganisationId: string | null) =>
  call(who, 'PUT', PATH, { body: { disciplineCode, consultantOrganisationId } });

/** A submittal of the discipline, checked by the contractor: it now waits for the consultant. */
async function atTheConsultant(disciplineCode: string): Promise<string> {
  const id = await create({ disciplineCode });
  await addRequiredFiles(id);
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
  return id;
}
const reviewingCompany = async (id: string) => (await openStep('checker', id)).organisationName;

describe('who may set where a discipline goes', () => {
  it('lets the consultant’s side set it and read it back', async () => {
    const saved = await save('librarian', 'ELE', MEP);

    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json<RoutingRules>().data).toEqual([
      { disciplineCode: 'ELE', consultantOrganisationId: MEP, consultantName: 'MEP consultant' },
    ]);
    const listed = await call('engineer', 'GET', PATH);
    expect(listed.json<RoutingRules>()).toEqual(saved.json<RoutingRules>());
  });

  it.each(['engineer', 'checker', 'manager'] as const)(
    'refuses the contractor’s %s, who must not choose the reviewer',
    async (who) => {
      expect((await save(who, 'ELE', null)).statusCode).toBe(403);
    },
  );

  it('takes only a consultant of the project', async () => {
    const answer = await save('librarian', 'MEC', IDS.contractor);

    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json<ProblemDetails>().code).toBe('REFERENCE_INVALID');
  });
});

describe('the database, under the routes', () => {
  const suspend = (status: 'active' | 'suspended') =>
    run(`update participants set status = $1 where project_id = $2 and organisation_id = $3`, [
      status,
      IDS.projectA1,
      IDS.consultant,
    ]);

  const write = (statement: 'insert' | 'update') =>
    fixture.asParty(IDS.consultant, (tx) =>
      tx.execute(
        statement === 'insert'
          ? sql`insert into review_routing_rules
                  (tenant_id, project_id, discipline_code, consultant_participant_id, active,
                   created_by, updated_by)
                select tenant_id, project_id, 'LAN', consultant_participant_id, true,
                       created_by, updated_by
                  from review_routing_rules where discipline_code = 'STR'`
          : sql`update review_routing_rules set active = false where discipline_code = 'STR'`,
      ),
    );

  it.each(['insert', 'update'] as const)(
    'refuses the %s of a rule by a suspended company',
    async (statement) => {
      expect((await save('librarian', 'STR', MEP)).statusCode).toBe(200);
      await suspend('suspended');
      try {
        await expect(write(statement)).rejects.toMatchObject({
          cause: { message: expect.stringMatching(/row-level security/) as string },
        });
      } finally {
        await suspend('active');
      }
      await expect(write(statement)).resolves.toBeDefined();
    },
  );
});

describe('a submittal of a discipline with a rule', () => {
  it('goes to the consultant the rule names, and others to the lead consultant', async () => {
    await save('librarian', 'ELE', MEP);

    const electrical = await atTheConsultant('ELE');
    const civil = await atTheConsultant('CIV');

    expect(await reviewingCompany(electrical)).toBe('MEP consultant');
    expect(await reviewingCompany(civil)).toBe('Consultant');
    await decided('mepResident', electrical, { outcome: 'approved' });
    expect((await read('engineer', electrical)).state).toBe('approved');
  });

  it('moves only the consultant’s review: the safety review stays where it was', async () => {
    await save('librarian', 'ARC', MEP);
    const id = await draft({ disciplineCode: 'ARC' });
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });

    const { reviewSteps } = await read('checker', id);

    expect(
      Object.fromEntries(reviewSteps.map((step) => [step.stepKey, step.organisationName])),
    ).toMatchObject({ consultantReview: 'MEP consultant', hseReview: 'Consultant' });
    await save('librarian', 'ARC', null);
  });

  it('is not decided by the lead consultant', async () => {
    await save('librarian', 'ELE', MEP);
    const id = await atTheConsultant('ELE');
    const open = await openStep('checker', id);

    const answer = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
      body: { outcome: 'approved' },
      version: open.rowVersion,
    });

    expect([403, 404]).toContain(answer.statusCode);
  });

  it('is refused, not sent elsewhere, when that consultant has left', async () => {
    await save('librarian', 'FIR', MEP);
    await run(`update participants set status = 'invited' where organisation_id = $1`, [MEP]);
    const id = await create({ disciplineCode: 'FIR' });
    await addRequiredFiles(id);

    const answer = await command('engineer', id, 'submit', {
      version: (await read('engineer', id)).rowVersion,
    });

    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json<ProblemDetails>().code).toBe('ROUTE_UNRESOLVED');
    expect((await read('engineer', id)).state).toBe('draft');
    await run(`update participants set status = 'active' where organisation_id = $1`, [MEP]);
  });

  it('goes to the lead consultant again once the rule is removed', async () => {
    await save('librarian', 'PLU', MEP);
    await save('librarian', 'PLU', null);

    expect(await reviewingCompany(await atTheConsultant('PLU'))).toBe('Consultant');
  });
});

describe('a routed discipline with a safety review', () => {
  it.each([
    ['the safety reviewer first', 'hse', 'mepResident'],
    ['the routed consultant first', 'mepResident', 'hse'],
  ] as const)('is decided with %s, and prints both sheets', async (_, first, second) => {
    await save('librarian', 'ARC', MEP);
    const id = await draft({ disciplineCode: 'ARC' });
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });

    await answers(first, id, { outcome: 'approved' });
    await answers(second, id, { outcome: 'approved' });

    const record = await read('engineer', id);
    expect(record.state).toBe('approved');
    // Each paper still speaks for its own reviewer's company, whoever's decision released the pair.
    const reviewers = record.reviewSteps.filter((step) => step.stepKey !== 'contractorCheck');
    expect(new Set(reviewers.map((step) => step.organisationId)).size).toBe(2);
    const { rows: found } = await run(
      `select j.cause_step_id as step, j.requested_org_id as asked,
              s.content -> 'data' -> 'review' ->> 'organisation' as printed
         from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
         join submittal_revisions r on r.id = j.record_id
        where r.submittal_id = $1 and j.template = 'review-sheet'`,
      [id],
    );
    const rows = found as { step: string; asked: string; printed: string }[];
    expect(rows.map((row) => [row.step, row.printed]).sort()).toEqual(
      reviewers.map((step) => [step.stepId, step.organisationName]).sort(),
    );
    const releasing = reviewers.find((step) => step.organisationId === rows[0]?.asked);
    expect(releasing, 'both are asked for by one of the two').toBeDefined();
    expect(new Set(rows.map((row) => row.asked)).size).toBe(1);
    expect(record.reviewSheets).toHaveLength(2);
    await save('librarian', 'ARC', null);
  });
});
