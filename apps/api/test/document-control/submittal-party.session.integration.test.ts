/**
 * The approval of a subcontractor or supplier (M23-8, U-106): the contractor proposes the company,
 * then the consultant and then the client decide. Real application and sessions.
 */
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addFile,
  call,
  command,
  commanded,
  COMMENT,
  create,
  decide,
  decided,
  openStep,
  read,
  run,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

const COMPANY = {
  proposedAs: 'subcontractor',
  companyName: 'Gulf Facade Works LLC',
  tradeLicenceNo: 'CN-1234567',
  companyClassification: 'Grade 2, facade works',
  approvedActivities: 'Curtain walls and aluminium cladding',
  companyReferences: 'Marina Heights podium; Creek Tower lobby',
  municipalityNote: 'Municipality approval requested',
};

/** What `create` fills in for a material submittal, which this kind does not have. */
const NOT_ASKED = { specSection: undefined, countryOfOrigin: undefined };

async function proposed(body: object = {}): Promise<string> {
  const id = await create({ kind: 'party_approval', ...NOT_ASKED, ...COMPANY, ...body });
  await addFile(id, 'primary');
  return id;
}

async function withClient(): Promise<string> {
  const id = await proposed();
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
  await decided('resident', id, { outcome: 'approved' });
  return id;
}

const codeOf = (response: { readonly body: string }) =>
  (JSON.parse(response.body) as { code: string }).code;

/** Whose sheet or stamp was asked for, and whether its chain is complete. */
async function papers(id: string): Promise<unknown[]> {
  const steps = (await read('resident', id)).reviewSteps;
  const { rows } = await run(
    `select j.cause_step_id, s.content -> 'data' -> 'review' -> 'chain' as chain
       from grt_document_render_jobs j
       join grt_document_render_snapshots s on s.job_id = j.id
       join submittal_revisions r on r.id = j.record_id where r.submittal_id = $1`,
    [id],
  );
  interface Row {
    readonly cause_step_id: string;
    readonly chain: { readonly complete: boolean } | null;
  }
  // A sheet's data holds `review.chain`; a stamp's does not, so a stamp would show as null.
  return (rows as Row[])
    .map((row) => [
      steps.find((step) => step.stepId === row.cause_step_id)?.stepKey,
      row.chain?.complete ?? 'stamp',
    ])
    .sort((a, b) => String(a).localeCompare(String(b)));
}

describe('what the contractor proposes', () => {
  it('is not sent before the company, its licence and its activities are named', async () => {
    const id = await create({ kind: 'party_approval', ...NOT_ASKED });

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(400);
    const missing = refused.json<{ errors: { path: string }[] }>().errors.map((each) => each.path);
    expect(missing.sort()).toEqual([
      'approvedActivities',
      'companyName',
      'files.primary',
      'proposedAs',
      'tradeLicenceNo',
    ]);
  });

  it('is read back as it was written', async () => {
    const id = await proposed();

    expect(await read('engineer', id)).toMatchObject(COMPANY);
  });

  it.each(['approvedActivities', 'companyReferences', 'companyClassification', 'municipalityNote'])(
    'carries no amount in %s',
    async (field) => {
      const refused = await call('engineer', 'POST', '/submittals', {
        body: { kind: 'party_approval', titleEn: 'Facade', [field]: 'Contract sum AED 250,000' },
      });

      expect(refused.statusCode, refused.body).toBe(422);
    },
  );
});

describe('the decision', () => {
  it('waits for the client after the consultant, and only then reads approved', async () => {
    const id = await withClient();
    const waiting = await read('developer', id);
    expect(waiting.state).toBe('in_review');
    expect((await openStep('developer', id)).stepKey).toBe('clientApproval');
    expect((await openStep('developer', id)).choices.map((choice) => choice.outcome)).toContain(
      'approved',
    );
    expect((await read('resident', id)).reviewSteps.flatMap((step) => step.choices)).toEqual([]);

    await decided('developer', id, { outcome: 'approved' });

    expect((await read('engineer', id)).state).toBe('approved');
  });

  it('issues a sheet for each of the two and stamps no file', async () => {
    const id = await withClient();
    await decided('developer', id, { outcome: 'approved' });

    expect(await papers(id)).toEqual([
      ['clientApproval', true],
      ['consultantReview', false],
    ]);
  });

  it('is sent back by the client with a date to send it again', async () => {
    const id = await withClient();

    await decided('developer', id, { outcome: 'rejected', comment: COMMENT });

    const back: SubmittalDetail = await read('engineer', id);
    expect(back.state).toBe('rejected');
    expect(back.resubmissionDueOn).not.toBeNull();
  });

  it('ends with the consultant when the consultant sends it back', async () => {
    const id = await proposed();
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });

    await decided('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });

    expect((await read('engineer', id)).state).toBe('returned');
    expect((await read('developer', id)).reviewSteps.map((step) => step.stepKey)).not.toContain(
      'clientApproval',
    );
  });

  it.each(['engineer', 'checker', 'resident'] as const)(
    'of the client is not taken by the %s',
    async (who) => {
      const id = await withClient();
      const step = await openStep('developer', id);

      const refused = await decide(who, id, { outcome: 'approved' }, step);

      expect([403, 404], refused.body).toContain(refused.statusCode);
      expect((await read('engineer', id)).state).toBe('in_review');
    },
  );

  it('is unknown to another contractor', async () => {
    const id = await withClient();

    const refused = await call('stranger', 'GET', `/submittals/${id}`);

    expect(refused.statusCode, refused.body).toBe(404);
  });
});

describe('a project where nobody can decide for the client', () => {
  it('cannot send a company for approval', async () => {
    const id = await proposed();
    await run(
      `update project_member_roles set role_key = 'developer_finance'
        where project_member_id in (select id from project_members where user_id = $1)`,
      [userOf('developer')],
    );
    try {
      const refused = await command('engineer', id, 'submit');

      expect(refused.statusCode, refused.body).toBe(422);
      expect(codeOf(refused)).toBe('SUBMITTAL_NO_REVIEWER');
    } finally {
      await run(
        `update project_member_roles set role_key = 'developer_representative'
          where project_member_id in (select id from project_members where user_id = $1)`,
        [userOf('developer')],
      );
    }
  });
});
