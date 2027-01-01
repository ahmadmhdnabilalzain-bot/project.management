/**
 * What happens after a submittal was sent (M02-4b): it comes back and is revised, is recalled or is
 * withdrawn. Real application, real sessions, real routes; only the identity provider, the uploaded
 * bytes and the copy job are stand-ins.
 */
import type { SubmittalDetail, SubmittalRevisionDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorkPackage } from '../support/work-package.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../src/platform/calendar/civil-date.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { IDS } from '../grants/grants-fixture.js';
import { askForCopy } from '../support/made-copies.js';
import {
  addFile,
  addRequiredFiles,
  call,
  command,
  commanded,
  create,
  DAY_MS,
  decide,
  decided,
  fixture,
  guardsTheCommand,
  openStep,
  read,
  refusesOthers,
  run,
  sentBack,
  sentForReview,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

describe('a submittal that was sent back', () => {
  it('is revised and sent again, and the answer stays as it was until then', async () => {
    const id = await sentBack();
    const answer = (await call('resident', 'GET', `/submittals/${id}`)).body;
    expect((await read('engineer', id)).actions).toEqual(['startRevision']);
    expect((await read('manager', id)).actions).toEqual(['withdraw', 'startRevision']);
    expect((await read('resident', id)).actions).toEqual([]);
    await refusesOthers(id, 'revisions');

    const before = await read('engineer', id);
    const draft = await guardsTheCommand('engineer', id, 'revisions');
    expect(draft).toMatchObject({
      state: 'draft',
      revisionNo: 2,
      ref: before.ref,
      titleEn: 'Lobby floor stone',
      files: [],
      reviewSteps: [],
      actions: ['edit', 'submit'],
    });
    // An `ETag` of the answered revision never matches the draft.
    expect(draft.rowVersion).toBeGreaterThan(before.rowVersion);
    expect(draft.revisions.map((revision) => revision.state)).toEqual(['draft', 'returned']);
    const second = await command('engineer', id, 'revisions');
    expect(second.statusCode, second.body).toBe(422);

    await addRequiredFiles(id);
    expect((await call('resident', 'GET', `/submittals/${id}`)).body).toBe(answer);

    const sent = await commanded('engineer', id, 'submit');
    expect(sent).toMatchObject({ state: 'in_review', revisionNo: 2, ref: before.ref });
    // The contractor checks first; the consultant still reads the first round, unchanged.
    expect((await call('resident', 'GET', `/submittals/${id}`)).body).toBe(answer);

    await decided('checker', id, { outcome: 'approved' });
    await decided('resident', id, { outcome: 'approved' });
    const approved = await read('engineer', id);
    expect(approved).toMatchObject({ state: 'approved', revisionNo: 2, actions: [] });
    expect(approved.revisions.map((revision) => revision.state)).toEqual(['approved', 'returned']);
    // Never once approved, and no revision after an approval yet.
    for (const verb of ['withdraw', 'revisions'] as const) {
      const refused = await command('manager', id, verb);
      expect(refused.statusCode, refused.body).toBe(422);
    }
  });

  it('gives the consultant 14 calendar days', async () => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });

    const [, review] = (await read('resident', id)).reviewSteps;
    // Until the end of the day in the UAE, moved off a weekend, whatever the hour it was opened.
    expect(dubaiDateOf(new Date(review?.dueAt ?? ''))).toBe(workingDay(14));
  });
});

describe('a recall', () => {
  it('returns the revision to its author, and it is sent again under the same number', async () => {
    const id = await sentForReview();
    const sent = await read('engineer', id);
    expect(sent.actions).toEqual(['recall']);
    // Only whoever sent it may take it back.
    expect((await read('checker', id)).actions).toEqual([]);
    const colleague = await command('checker', id, 'recall');
    expect(colleague.statusCode, colleague.body).toBe(403);
    await refusesOthers(id, 'recall');

    const back = await guardsTheCommand('engineer', id, 'recall');
    expect(back).toMatchObject({
      state: 'draft',
      revisionNo: 1,
      ref: sent.ref,
      reviewSteps: [],
      actions: ['edit', 'submit'],
    });
    expect(back.files).toHaveLength(2);
    expect((await call('resident', 'GET', `/submittals/${id}`)).statusCode).toBe(404);

    const again = await commanded('engineer', id, 'submit');
    expect(again).toMatchObject({ state: 'in_review', ref: sent.ref });
    // The steps of the recalled round are not shown beside the new ones.
    expect(again.reviewSteps.map((step) => step.status)).toEqual(['open']);
    await decided('checker', id, { outcome: 'approved' });
    await decided('resident', id, { outcome: 'approved' });
    expect((await read('engineer', id)).state).toBe('approved');
  });

  it('is refused once a step has a decision', async () => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });

    expect((await read('engineer', id)).actions).toEqual([]);
    const refused = await command('engineer', id, 'recall');
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'RECALL_NOT_ALLOWED' });
  });

  it('also follows a return, on the second revision', async () => {
    const id = await sentBack();
    await commanded('engineer', id, 'revisions');
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');

    const back = await commanded('engineer', id, 'recall');

    expect(back).toMatchObject({ state: 'draft', revisionNo: 2 });
    const again = await commanded('engineer', id, 'submit');
    expect(again).toMatchObject({ state: 'in_review', revisionNo: 2 });
  });

  /** A submittal at the contractor's check, with what each of the two has read of it. */
  async function readByBoth() {
    const id = await sentForReview();
    const { rowVersion } = await read('engineer', id);
    // Read before anything happens: after a recall, there is no open step to find.
    return { id, rowVersion, step: await openStep('checker', id) };
  }

  /** Whoever comes second read something that has changed since, and is told exactly that. */
  const expectStale = (response: { statusCode: number; body: string; json: () => unknown }) => {
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: 'STALE_VERSION' });
  };

  it('before the decision: the decision is refused as stale', async () => {
    const { id, rowVersion, step } = await readByBoth();

    const recall = await command('engineer', id, 'recall', { version: rowVersion });
    expect(recall.statusCode, recall.body).toBe(200);
    expectStale(await decide('checker', id, { outcome: 'approved' }, step));

    expect((await read('engineer', id)).state).toBe('draft');
  });

  it('after the decision: the recall is refused as stale', async () => {
    const { id, rowVersion, step } = await readByBoth();

    const decision = await decide('checker', id, { outcome: 'approved' }, step);
    expect(decision.statusCode, decision.body).toBe(200);
    // The approval opens the consultant's step, whose due date is written to the revision.
    expectStale(await command('engineer', id, 'recall', { version: rowVersion }));

    expect((await read('engineer', id)).state).toBe('in_review');
  });

  it.each(Array.from({ length: 4 }, (_, round) => round))(
    'and a decision at the same moment cannot both win (round %i)',
    async () => {
      const { id, rowVersion, step } = await readByBoth();

      const [recall, decision] = await Promise.all([
        command('engineer', id, 'recall', { version: rowVersion }),
        decide('checker', id, { outcome: 'approved' }, step),
      ]);

      const after = await read('engineer', id);
      if (recall.statusCode === 200) {
        expectStale(decision);
        expect(after.state).toBe('draft');
      } else {
        expect(decision.statusCode, decision.body).toBe(200);
        expectStale(recall);
        expect(after.state).toBe('in_review');
      }
    },
  );
});

describe('a withdrawal', () => {
  it('by the manager ends a submittal somebody else sent', async () => {
    const id = await sentBack();
    await refusesOthers(id, 'withdraw');
    const engineer = await command('engineer', id, 'withdraw');
    expect(engineer.statusCode, engineer.body).toBe(403);

    const gone = await guardsTheCommand('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1, actions: ['startRevision'] });
    expect((await read('resident', id)).state).toBe('withdrawn');
  });

  it('by the manager who sent it is their own act on the chain', async () => {
    const id = await sentBack('manager');

    expect(await commanded('manager', id, 'withdraw')).toMatchObject({ state: 'withdrawn' });
  });

  it('throws away the draft of a next revision', async () => {
    const id = await sentBack();
    await commanded('engineer', id, 'revisions');

    const gone = await commanded('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1 });
    expect(gone.revisions).toHaveLength(1);
    expect((await read('resident', id)).state).toBe('withdrawn');
  });

  it('closes the answered revision when a later one was recalled', async () => {
    const id = await sentBack();
    await commanded('engineer', id, 'revisions');
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await commanded('engineer', id, 'recall');

    const gone = await commanded('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1 });
    expect((await read('resident', id)).state).toBe('withdrawn');
  });

  it('of a first draft needs no chain', async () => {
    const id = await create();

    const gone = await commanded('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1, ref: null });
  });
});

const jobOf = async (attachmentId: string) => {
  const { rows } = await run(`select requests from grt_document_jobs where attachment_id = $1`, [
    attachmentId,
  ]);
  return (rows[0] as { requests: number } | undefined)?.requests;
};

describe('the copies a submit needs', () => {
  it('names a file whose copy is not made, and asks for it again', async () => {
    const id = await create();
    await addFile(id, 'datasheet');
    const waiting = await addFile(id, 'compliance_statement', false);
    const { revisionId } = await read('engineer', id);
    await fixture.asParty(IDS.contractor, (tx) =>
      askForCopy(tx, { attachmentId: waiting, revisionId, userId: userOf('engineer') }),
    );
    await run(
      `update grt_document_jobs set requested_at = now() - interval '1 hour'
        where attachment_id = $1`,
      [waiting],
    );

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({
      code: 'SUBMITTAL_COPY_NOT_READY',
      errors: [{ path: `files.${waiting}` }],
    });
    expect((await read('engineer', id)).state).toBe('draft');
    expect(await jobOf(waiting)).toBe(2);
  });

  it('names a file that cannot be prepared, and why', async () => {
    const id = await create();
    await addFile(id, 'datasheet');
    const locked = await addFile(id, 'compliance_statement', false);
    const { revisionId } = await read('engineer', id);
    await fixture.asParty(IDS.contractor, (tx) =>
      askForCopy(tx, { attachmentId: locked, revisionId, userId: userOf('engineer') }),
    );
    await run(
      `update grt_document_jobs set status = 'failed', failure_code = 'SOURCE_ENCRYPTED'
        where attachment_id = $1`,
      [locked],
    );

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({
      code: 'SUBMITTAL_COPY_REFUSED',
      errors: [{ path: `files.${locked}`, message: 'SOURCE_ENCRYPTED' }],
    });
  });
});

describe('the drawing number a shop drawing names', () => {
  it('has to be that of the sheet which answers to this revision', async () => {
    const trade = await seedWorkPackage(run, {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      userId: userOf('engineer'),
    });
    const id = await create({
      kind: 'shop_drawing',
      specSection: undefined,
      countryOfOrigin: undefined,
      wbsNodeId: trade,
      drawingRef: 'SD-OTHER',
    });
    await addFile(id, 'primary');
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
    await drawings.createRevision(owner, sheet.id, {
      reasonForIssue: 'First issue',
      sourceSubmittalRevisionId: (await read('engineer', id)).revisionId,
    });

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({
      code: 'DRAWING_REFERENCE_MISMATCH',
      errors: [{ path: 'drawingRef' }],
    });
  });
});

describe('the copy for review of each file, as a response says it', () => {
  const states = (submittal: SubmittalDetail) =>
    Object.fromEntries(
      submittal.files.map((file) => [file.attachmentId, [file.copyState, file.copyFailureCode]]),
    );

  it('says of each file whether its copy is made, coming or refused', async () => {
    const id = await create();
    const made = await addFile(id, 'datasheet');
    const coming = await addFile(id, 'compliance_statement', false);
    const locked = await addFile(id, 'supporting', false);
    const { revisionId } = await read('engineer', id);
    await fixture.asParty(IDS.contractor, (tx) =>
      askForCopy(tx, { attachmentId: locked, revisionId, userId: userOf('engineer') }),
    );
    await run(
      `update grt_document_jobs set status = 'failed', failure_code = 'SOURCE_ENCRYPTED'
        where attachment_id = $1`,
      [locked],
    );

    expect(states(await read('engineer', id))).toEqual({
      [made]: ['ready', null],
      [coming]: ['pending', null],
      [locked]: ['refused', 'SOURCE_ENCRYPTED'],
    });
  });

  it('says so to the company that reviews, which holds the record', async () => {
    const id = await sentForReview();
    // The consultant is given the record once the contractor's own check has passed it.
    await decided('checker', id, { outcome: 'approved' });

    const seen = await read('resident', id);

    expect(Object.values(states(seen))).toEqual([
      ['ready', null],
      ['ready', null],
    ]);
    const revision = await call(
      'resident',
      'GET',
      `/submittals/${id}/revisions/${seen.revisionId}`,
    );
    expect(revision.statusCode, revision.body).toBe(200);
    for (const file of [...seen.files, ...revision.json<SubmittalRevisionDetail>().files]) {
      expect(Object.keys(file).sort()).toEqual([
        'attachmentId',
        'copyFailureCode',
        'copyState',
        'role',
      ]);
    }
  });
});

describe('the work package a submittal names, as a response says it', () => {
  it('carries its code and names to whoever may read the record', async () => {
    const trade = await seedWorkPackage(
      run,
      { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: userOf('engineer') },
      {
        code: 'FLR',
        nameEn: 'Flooring',
        nameAr: 'الأرضيات',
      },
    );
    const id = await create({ wbsNodeId: trade });
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });

    expect((await read('resident', id)).workPackage).toEqual({
      code: 'FLR',
      nameEn: 'Flooring',
      nameAr: 'الأرضيات',
      parents: [],
    });
    expect((await read('engineer', await create())).workPackage).toBeNull();

    // It stays named after it is archived, though it can no longer be chosen.
    await run(`update wbs_nodes set deleted_at = now() where id = $1`, [trade]);
    expect((await read('resident', id)).workPackage).toMatchObject({ code: 'FLR' });
  });
});

/** Today in the UAE, and dates counted from it past weekends and holidays. */
const dubaiToday = () => new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10);
const calendarDay = (days: number) =>
  new Date(Date.parse(`${dubaiToday()}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** The tenant of these tests keeps Saturday and Sunday off and has no holidays. */
const workingDay = (days: number): string => {
  let at = days;
  while ([0, 6].includes(new Date(`${calendarDay(at)}T00:00:00Z`).getUTCDay())) at += 1;
  return calendarDay(at);
};
const dayOff = (): string => {
  let at = 3;
  while (![0, 6].includes(new Date(`${calendarDay(at)}T00:00:00Z`).getUTCDay())) at += 1;
  return calendarDay(at);
};

describe('the date a review is due', () => {
  const toConsultant = async () => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });
    return id;
  };

  it('is not there while the contractor checks: those days are not the consultant’s', async () => {
    const id = await sentForReview();
    expect((await read('engineer', id)).reviewDueOn).toBeNull();
  });

  it('is fixed when it reaches the consultant, on a working day, and every party reads it', async () => {
    const id = await toConsultant();
    const due = workingDay(14);
    for (const who of ['engineer', 'resident'] as const) {
      expect((await read(who, id)).reviewDueOn).toBe(due);
    }
    // One date: the reminders of the step run to the end of it.
    expect((await openStep('resident', id)).dueAt).toBe(`${due}T19:59:59.000Z`);
  });

  it('cannot be moved once given', async () => {
    const id = await toConsultant();
    const { revisionId } = await read('engineer', id);
    await expect(
      run(`update submittal_revisions set review_due_on = review_due_on + 1 where id = $1`, [
        revisionId,
      ]),
    ).rejects.toThrow(/review due date/);
  });

  it('lists the reviews that are late', async () => {
    const id = await toConsultant();
    const late = async () => {
      const response = await call('engineer', 'GET', `/submittals?filter[review]=late&limit=100`);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ data: { id: string }[] }>().data.map((entry) => entry.id);
    };
    expect(await late()).not.toContain(id);

    // As it would stand three weeks on: only the database's owner can write an earlier date.
    await run(`alter table submittal_revisions disable trigger submittal_review_due_is_kept`, []);
    await run(`update submittal_revisions set review_due_on = $2 where submittal_id = $1`, [
      id,
      calendarDay(-2),
    ]);
    await run(`alter table submittal_revisions enable trigger submittal_review_due_is_kept`, []);
    expect(await late()).toContain(id);

    await decided('resident', id, { outcome: 'approved' });
    expect(await late()).not.toContain(id);
  });
});

describe('the date to send a returned submittal again', () => {
  const COMMENT = 'Add the test report and send it again.';
  const returned = async (terms: object) => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });
    const response = await decide('resident', id, {
      outcome: 'revise_and_resubmit',
      comment: COMMENT,
      ...terms,
    });
    return { id, response };
  };

  it('is offered to the reviewer, seven days on', async () => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });
    expect((await read('resident', id)).proposedResubmissionOn).toBe(workingDay(7));
  });

  it('is the date the consultant names, read by the contractor', async () => {
    const { id, response } = await returned({ resubmissionDueOn: workingDay(10) });
    expect(response.statusCode, response.body).toBe(200);
    expect((await read('engineer', id)).resubmissionDueOn).toBe(workingDay(10));
  });

  it('is the offered one when none is named', async () => {
    const { id } = await returned({});
    expect((await read('engineer', id)).resubmissionDueOn).toBe(workingDay(7));
  });

  it.each([
    ['today', () => dubaiToday()],
    ['years away', () => calendarDay(4000)],
    ['a day off', dayOff],
  ])('is refused when it is %s, and nothing is decided', async (_what, date) => {
    const { id, response } = await returned({ resubmissionDueOn: date() });
    expect(response.statusCode, response.body).toBe(400);
    expect((await read('engineer', id)).state).toBe('in_review');
  });

  it('is not the contractor’s own check to give', async () => {
    const id = await sentForReview();
    const response = await decide('checker', id, {
      outcome: 'revise_and_resubmit',
      comment: COMMENT,
      resubmissionDueOn: workingDay(5),
    });
    expect(response.statusCode, response.body).toBe(400);
  });

  it('does not change once given', async () => {
    const { id } = await returned({});
    await expect(
      run(
        `update submittal_revisions set resubmission_due_on = resubmission_due_on + 1
          where submittal_id = $1`,
        [id],
      ),
    ).rejects.toThrow(/resubmission due date/);
  });
});
