/**
 * The review's points on what follows an answer (M02-4b follow-up): who may still recall, what a
 * withdrawal shows, earlier revisions, work waiting for the contractor, and the copies.
 */
import { randomUUID } from 'node:crypto';
import type { SubmittalDetail, SubmittalRevisionDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorkPackage } from '../support/work-package.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { describeSubmittals } from '../../src/modules/document-control/submittals/submittal.describe.js';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { recordingLogger } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
import { waitForLockWait } from '../support/lock-wait.js';
import {
  addFile,
  addRequiredFiles,
  call,
  command,
  commanded,
  create,
  decided,
  fixture,
  read,
  run,
  sentBack,
  sentForReview,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

const revisionOf = async (
  who: 'engineer' | 'resident' | 'developer' | 'stranger',
  id: string,
  revisionId: string,
) => call(who, 'GET', `/submittals/${id}/revisions/${revisionId}`);

const listed = async (who: 'engineer' | 'resident', query: string) => {
  const response = await call(who, 'GET', `/submittals?limit=200&${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: { id: string; state: string }[] }>().data.map((row) => row.id);
};

/** Sent, checked and waiting with the consultant. */
async function withTheConsultant(): Promise<string> {
  const id = await sentForReview();
  await decided('checker', id, { outcome: 'approved' });
  return id;
}

/** A second revision, sent, and waiting at the contractor's own check. */
async function revised(id: string): Promise<SubmittalDetail> {
  await commanded('engineer', id, 'revisions');
  await addRequiredFiles(id);
  return commanded('engineer', id, 'submit');
}

describe('once another company has been given the record', () => {
  it('is not recalled, and says what to do instead', async () => {
    const id = await withTheConsultant();
    expect((await read('engineer', id)).actions).toEqual([]);
    expect((await read('manager', id)).actions).toEqual(['withdraw']);

    const refused = await command('engineer', id, 'recall');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({
      code: 'RECALL_NOT_ALLOWED',
      detail: expect.stringMatching(/withdraw it and send a new revision/) as string,
    });
  });

  it('is withdrawn during the review and sent as a new revision under its number', async () => {
    const id = await withTheConsultant();
    const sent = await read('engineer', id);

    const gone = await commanded('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1 });
    expect((await read('resident', id)).state).toBe('withdrawn');
    const { rows } = await run(
      `select actor_id from audit_event where record_id = $1 and action = 'submittal.withdraw'`,
      [id],
    );
    expect(rows).toEqual([{ actor_id: userOf('manager') }]);
    expect((await read('engineer', id)).actions).toEqual(['startRevision']);

    const answer = (await call('resident', 'GET', `/submittals/${id}`)).body;
    await commanded('engineer', id, 'revisions');
    await addRequiredFiles(id);
    expect((await call('resident', 'GET', `/submittals/${id}`)).body).toBe(answer);
    const again = await commanded('engineer', id, 'submit');
    expect(again).toMatchObject({ state: 'in_review', revisionNo: 2, ref: sent.ref });
    expect((await call('resident', 'GET', `/submittals/${id}`)).body).toBe(answer);

    await decided('checker', id, { outcome: 'approved' });
    expect(await read('resident', id)).toMatchObject({ state: 'in_review', revisionNo: 2 });
  });
});

describe('a withdrawal', () => {
  it('is seen by a company that only holds an older, answered revision', async () => {
    const id = await sentBack();
    const second = await revised(id);
    await decided('checker', id, { outcome: 'revise_and_resubmit', comment: 'Wrong grid.' });

    await commanded('manager', id, 'withdraw');

    const seen = await read('resident', id);
    expect(seen).toMatchObject({ state: 'withdrawn', revisionNo: 1, outcomeCode: null });
    expect(seen.revisions.map((revision) => revision.revisionNo)).toEqual([1]);
    expect(JSON.stringify(seen)).not.toContain(second.revisionId);
    expect(await listed('resident', 'filter[state]=withdrawn')).toContain(id);
    expect(await listed('resident', 'filter[state]=returned')).not.toContain(id);
  });

  it('can be followed by a new revision, whose number passes a discarded draft', async () => {
    const id = await sentBack();
    const draft = await commanded('engineer', id, 'revisions');
    await commanded('manager', id, 'withdraw');
    const { rows } = await run(`select state from submittal_revisions where id = $1`, [
      draft.revisionId,
    ]);
    expect(rows).toEqual([{ state: 'discarded' }]);

    const next = await commanded('engineer', id, 'revisions');

    expect(next).toMatchObject({ state: 'draft', revisionNo: 3 });
    // No `ETag` given out before, the discarded draft's included, matches the new draft.
    expect(next.rowVersion).toBeGreaterThan(draft.rowVersion);
  });

  it.each([
    ['revisions', 'withdraw'],
    ['withdraw', 'revisions'],
  ] as const)(
    'and a new revision at once take turns: %s first, then %s is refused',
    async (firstVerb, secondVerb) => {
      const id = await sentBack();
      const { rowVersion } = await read('manager', id);
      const holder = await fixture.postgres.adminPool.connect();
      try {
        await holder.query('begin');
        await holder.query(`select 1 from submittals where id = $1 for update`, [id]);
        const first = command('manager', id, firstVerb, { version: rowVersion });
        await waitForLockWait(fixture.postgres.adminPool, first);
        const second = command('manager', id, secondVerb, { version: rowVersion });
        await new Promise((resolve) => setTimeout(resolve, 500));
        await holder.query('commit');
        const answers = await Promise.all([first, second]);

        expect(answers.map((answer) => answer.statusCode < 300)).toEqual([true, false]);
        expect(answers[1].statusCode, answers[1].body).toBeLessThan(500);
      } finally {
        holder.release();
      }
    },
  );
});

describe('what a notice of a withdrawn submittal says', () => {
  const statusFor = async (
    who: 'engineer' | 'resident',
    organisationId: string,
    id: string,
  ): Promise<string | undefined> => {
    const describeFor = describeSubmittals(fixture.database, recordingLogger());
    const shown = await describeFor(
      { tenantId: IDS.tenantA, userId: userOf(who), organisationId, locale: 'en' },
      [{ type: 'submittal', id, projectId: IDS.projectA1 }],
    );
    return shown.get(id)?.status;
  };

  it('is what the register says to a consultant who holds an older answered revision', async () => {
    const id = await sentBack();
    await revised(id);
    await decided('checker', id, { outcome: 'revise_and_resubmit', comment: 'Wrong grid.' });
    await commanded('manager', id, 'withdraw');

    expect(await statusFor('resident', IDS.consultant, id)).toBe('withdrawn');
  });

  it('is what the register says to the contractor, after a recalled revision', async () => {
    const id = await sentBack();
    await revised(id);
    await commanded('engineer', id, 'recall');
    await commanded('manager', id, 'withdraw');

    expect(await statusFor('engineer', IDS.contractor, id)).toBe('withdrawn');
  });
});

describe('a withdrawal and a decision at the same moment', () => {
  const answered = async (withdrawalFirst: boolean) => {
    const id = await withTheConsultant();
    const { rowVersion } = await read('manager', id);
    const open = (await read('resident', id)).reviewSteps.find((step) => step.status === 'open');
    const withdrawal = () => command('manager', id, 'withdraw', { version: rowVersion });
    const decision = () =>
      call('resident', 'POST', `/workflow/steps/${open?.stepId ?? ''}/decisions`, {
        body: { outcome: 'approved' },
        version: open?.rowVersion ?? 0,
      });
    const [start, then] = withdrawalFirst ? [withdrawal, decision] : [decision, withdrawal];
    const holder = await fixture.postgres.adminPool.connect();
    try {
      await holder.query('begin');
      await holder.query(`select 1 from submittals where id = $1 for update`, [id]);
      const first = start();
      await waitForLockWait(fixture.postgres.adminPool, first);
      const second = then();
      await new Promise((resolve) => setTimeout(resolve, 500));
      await holder.query('commit');
      const [winner, loser] = await Promise.all([first, second]);
      return { winner, loser, state: (await read('engineer', id)).state };
    } finally {
      holder.release();
    }
  };

  it('keeps the withdrawal that came first and tells the reviewer the step changed', async () => {
    const { winner, loser, state } = await answered(true);

    expect(winner.statusCode, winner.body).toBe(200);
    expect(loser.statusCode, loser.body).toBe(409);
    expect(loser.json(), loser.body).toMatchObject({ code: 'STALE_VERSION' });
    expect(state).toBe('withdrawn');
  });

  it('keeps the approval that came first and refuses the withdrawal', async () => {
    const { winner, loser, state } = await answered(false);

    expect(winner.statusCode, winner.body).toBe(200);
    expect(loser.statusCode, loser.body).toBe(409);
    expect(loser.json()).toMatchObject({ code: 'STALE_VERSION' });
    expect(state).toBe('approved');
  });
});

describe('an earlier revision', () => {
  it('stays readable with its files and comment by whoever was given it', async () => {
    const id = await sentBack();
    const first = await read('engineer', id);
    const second = await revised(id);

    const response = await revisionOf('resident', id, first.revisionId);

    expect(response.statusCode, response.body).toBe(200);
    const revision = response.json<SubmittalRevisionDetail>();
    expect(revision).toMatchObject({ revisionNo: 1, state: 'returned', outcomeCode: 'C' });
    expect(revision.files).toEqual(first.files);
    expect(revision.reviewSteps.at(-1)?.comment).toMatch(/slip resistance/);
    const file = first.files[0]?.attachmentId ?? '';
    const attached = await call('resident', 'GET', `/attachments/${file}`);
    expect(attached.statusCode, attached.body).toBe(200);

    expect((await revisionOf('resident', id, second.revisionId)).statusCode).toBe(404);
    // The developer reads what reached the consultant, and no round that has not yet.
    expect((await revisionOf('developer', id, first.revisionId)).statusCode).toBe(200);
    expect((await revisionOf('developer', id, second.revisionId)).statusCode).toBe(404);
    expect((await revisionOf('stranger', id, first.revisionId)).statusCode).toBe(404);
    expect((await revisionOf('engineer', randomUUID(), first.revisionId)).statusCode).toBe(404);
    const own = await revisionOf('engineer', id, second.revisionId);
    expect(own.json<SubmittalRevisionDetail>()).toMatchObject({ revisionNo: 2 });
  });
});

describe('a revision read', () => {
  it('is hidden from a reader whose role does not reach its discipline, grant or not', async () => {
    const id = await sentBack();
    const { revisionId } = await read('engineer', id);
    const disciplines = (value: string) =>
      run(
        `update project_member_roles r set abac_conditions = $2 from project_members m
          where r.project_member_id = m.id and m.user_id = $1`,
        [userOf('resident'), `{"disciplines": ${value}, "locations": "all"}`],
      );
    await disciplines('["MEP"]');
    try {
      expect((await revisionOf('resident', id, revisionId)).statusCode).toBe(404);
    } finally {
      await disciplines('"all"');
    }
    expect((await revisionOf('resident', id, revisionId)).statusCode).toBe(200);
  });

  it('still shows the code of a revision sent back before the withdrawal', async () => {
    const id = await sentBack();
    const { revisionId } = await read('engineer', id);

    const gone = await commanded('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn' });
    for (const who of ['engineer', 'resident'] as const) {
      const response = await revisionOf(who, id, revisionId);
      expect(response.json<SubmittalRevisionDetail>()).toMatchObject({
        state: 'returned',
        outcomeCode: 'C',
      });
    }
  });
});

describe('a returned submittal', () => {
  it('waits for its contractor until a new revision is sent', async () => {
    const id = await sentBack();
    const waiting = 'filter[waitingOn]=me';
    expect(await listed('engineer', waiting)).toContain(id);
    expect(await listed('resident', waiting)).not.toContain(id);

    await commanded('engineer', id, 'revisions');
    expect(await listed('engineer', waiting)).toContain(id);

    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });
    expect(await listed('engineer', waiting)).not.toContain(id);
  });

  it('waits no longer once it is withdrawn, also after a recalled revision', async () => {
    const id = await sentBack();
    await revised(id);
    await commanded('engineer', id, 'recall');

    await commanded('manager', id, 'withdraw');

    expect(await listed('engineer', 'filter[waitingOn]=me')).not.toContain(id);
  });
});

describe('a file uploaded before copies were made', () => {
  it('has its copy asked for by the submit that refuses it', async () => {
    const id = await create();
    await addFile(id, 'datasheet');
    const old = await addFile(id, 'compliance_statement', false);

    const refused = await command('engineer', id, 'submit');

    expect(refused.json()).toMatchObject({ code: 'SUBMITTAL_COPY_NOT_READY' });
    const { rows } = await run(
      `select status, requests from grt_document_jobs where attachment_id = $1`,
      [old],
    );
    expect(rows).toEqual([{ status: 'queued', requests: 1 }]);
  });
});

describe('a shop drawing that names its sheet in other letters and spaces', () => {
  it('is sent', async () => {
    const trade = await seedWorkPackage(run, {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      userId: userOf('engineer'),
    });
    const drawings = new DrawingService(
      fixture.database,
      new NumberingService({ debug: () => undefined }),
      fixture.grants,
      new AuditWriter(),
      { forDownload: () => Promise.reject(new Error('No file is opened here.')) } as never,
      { isApproved: () => Promise.resolve(false) },
    );
    const owner = {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      userId: userOf('engineer'),
      orgId: IDS.contractor,
    };
    const sheet = await drawings.create(owner, {
      titleEn: 'Grid',
      disciplineCode: 'ARC',
      drawingType: 'shop_drawing',
    });
    const id = await create({
      kind: 'shop_drawing',
      specSection: undefined,
      countryOfOrigin: undefined,
      wbsNodeId: trade,
      drawingRef: `  ${sheet.ref.toLowerCase()} `,
    });
    await addFile(id, 'primary');
    await drawings.createRevision(owner, sheet.id, {
      reasonForIssue: 'First issue',
      sourceSubmittalRevisionId: (await read('engineer', id)).revisionId,
    });

    await commanded('engineer', id, 'submit');
  });
});

/** Last: it publishes a chain of its own, which later submits of this file would follow. */
describe('a chain of the tenant that asks the consultant first', () => {
  beforeAll(async () => {
    const [check, review] = SUBMITTAL_CHAIN_WITHOUT_SIGNATURE.stages;
    await fixture.asParty(IDS.contractor, (tx) =>
      new TemplateRepository().publish(tx, {
        tenantId: IDS.tenantA,
        templateKey: '02.submittal_review',
        definition: { stages: [review, check] },
        // A chain of the tenant's own: one with no publisher is replaced by the default at submit.
        publishedBy: userOf('manager'),
      }),
    );
  });

  it('gives no recall once the consultant has the record, though nothing is decided', async () => {
    const id = await sentForReview();
    expect((await read('resident', id)).state).toBe('in_review');
    expect((await read('engineer', id)).actions).toEqual([]);

    const refused = await command('engineer', id, 'recall');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'RECALL_NOT_ALLOWED' });
    expect((await read('resident', id)).state).toBe('in_review');
  });

  it('tells the contractor nothing of an answer that a withdrawal cut off', async () => {
    const id = await sentForReview();
    await decided('resident', id, { outcome: 'approved_with_comments', comment: 'Seal joints.' });
    expect((await read('engineer', id)).state).toBe('in_review');

    await commanded('manager', id, 'withdraw');

    const [review] = (await read('engineer', id)).reviewSteps;
    expect(review).toMatchObject({
      stepKey: 'consultantReview',
      outcome: null,
      outcomeCode: null,
      comment: null,
    });
    expect((await read('resident', id)).reviewSteps[0]?.outcomeCode).toBe('B');
  });
});
