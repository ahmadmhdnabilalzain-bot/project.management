/** Which consultant reviews a discipline (design 02 §2.13.3), in real sessions. */
import type { ProblemDetails, RoutingRules } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  addRequiredFiles,
  call,
  command,
  commanded,
  create,
  decided,
  join,
  openStep,
  type Person,
  read,
  run,
  startStory,
  stopStory,
} from './submittal-story.fixture.js';
import { draft, seedActivity } from './submittal-hse.fixture.js';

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
