import {
  exportJobSchema,
  issuedMinutesSchema,
  meetingMinutesSchema,
  type IssuedMinutesResponse,
} from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  asCompany,
  colleagueOf,
  consultant,
  contractor,
  drafted,
  fixtureRun,
  issue,
  meeting,
  note,
  outsider,
  read,
  setStanding,
  write,
  type Party,
  workerDatabase,
} from './support/minutes-world.js';
import { exportWorker } from './support/export-worker.js';
import { EventError } from '../src/platform/events/errors.js';

/** The approval of issued minutes: the chair company approves, never the person who issued. */

/** A second person of the chair company who may approve; the first one issues. */
let approver: Party;

beforeAll(async () => {
  approver = await colleagueOf(consultant, 'resident_engineer');
});

const issuedBy = async (who: Party, code: string): Promise<string> => {
  const held = await meeting(code);
  const page = await drafted(held.id, [note('For everybody')]);
  const answer = await issue(who, held.id, page.draft?.rowVersion ?? 0);
  expect(answer.statusCode, answer.body).toBe(200);
  const id = meetingMinutesSchema.parse(answer.json()).issued?.id;
  if (id === undefined) throw new Error('Nothing was issued.');
  return id;
};

const seenBy = async (who: Party, id: string): Promise<IssuedMinutesResponse> => {
  const answer = await read(who, `${BASE}/minutes/${id}`);
  expect(answer.statusCode, answer.body).toBe(200);
  return issuedMinutesSchema.parse(answer.json());
};

const decide = (who: Party, step: { stepId: string; rowVersion: number }) =>
  write(
    who,
    'POST',
    `${BASE}/workflow/steps/${step.stepId}/decisions`,
    { outcome: 'approved' },
    step.rowVersion,
  );

const openStepOf = async (id: string) => {
  const { openStep } = await seenBy(approver, id);
  if (openStep === null) throw new Error('The approver has no step to decide.');
  return openStep;
};

describe('the approval of issued minutes', () => {
  it('is_asked_of_a_colleague_of_the_issuer_and_everybody_then_sees_who_approved', async () => {
    const id = await issuedBy(consultant, 'APPR');
    for (const who of [consultant, contractor]) {
      expect(await seenBy(who, id)).toMatchObject({
        status: 'issued_for_comment',
        approval: null,
        openStep: null,
      });
    }

    const answer = await decide(approver, await openStepOf(id));
    expect(answer.statusCode, answer.body).toBe(200);

    for (const who of [consultant, contractor, approver]) {
      const after = await seenBy(who, id);
      expect(after.status).toBe('approved');
      expect(after.openStep).toBeNull();
      expect(after.approval?.approvedByName).not.toBe('');
      expect(Date.parse(after.approval?.approvedAt ?? '')).not.toBeNaN();
    }
  });

  it('is_refused_to_the_person_who_issued_and_to_another_company', async () => {
    const id = await issuedBy(consultant, 'REFU');
    const step = await openStepOf(id);
    for (const who of [consultant, contractor]) {
      const refused = await decide(who, step);
      expect([403, 404], refused.body).toContain(refused.statusCode);
    }
    expect((await seenBy(approver, id)).status).toBe('issued_for_comment');
  });

  it('is_refused_while_the_chair_company_is_suspended', async () => {
    const id = await issuedBy(consultant, 'STOP');
    const step = await openStepOf(id);
    await setStanding(consultant, 'suspended');
    await setStanding(approver, 'suspended');
    try {
      const refused = await decide(approver, step);
      expect([403, 404], refused.body).toContain(refused.statusCode);
    } finally {
      await setStanding(consultant, 'active');
      await setStanding(approver, 'active');
    }
    expect((await seenBy(approver, id)).status).toBe('issued_for_comment');
  });

  it('never_stops_the_issue_when_nobody_else_of_the_chair_company_can_approve', async () => {
    const without = (deleted: boolean) =>
      fixtureRun(
        `update project_members set deleted_at = case when $2 then now() end where user_id = $1`,
        [approver.person.userId, deleted],
      );
    await without(true);
    try {
      const id = await issuedBy(consultant, 'NOBO');
      expect(await seenBy(consultant, id)).toMatchObject({
        status: 'issued_for_comment',
        openStep: null,
      });
    } finally {
      await without(false);
    }
  });

  it('leaves_the_issued_content_and_other_companies_rows_untouchable_in_the_database', async () => {
    const id = await issuedBy(consultant, 'LOCK');
    await expect(
      asCompany(consultant, `update meeting_minutes set title_en = 'Rewritten' where id = '${id}'`),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    expect(
      await asCompany(
        contractor,
        `update meeting_minutes set workflow_instance_id = null where id = '${id}' returning id`,
      ),
    ).toEqual([]);
  });
});

describe('the file of the minutes', () => {
  const FILE = { dataset: 'meeting-minutes', format: 'pdf', locale: 'ar' };
  const exportOf = async (who: Party, minutesId: string) => {
    const asked = await write(who, 'POST', `${BASE}/exports`, {
      ...FILE,
      filters: { minutesId },
    });
    expect(asked.statusCode, asked.body).toBe(202);
    const { id } = exportJobSchema.parse(asked.json());
    const worker = exportWorker(fixtureRun);
    // A final refusal is thrown to the worker and kept on the job.
    await worker.run(workerDatabase(), id).catch((error: unknown) => {
      if (!(error instanceof EventError)) throw error;
    });
    const done = exportJobSchema.parse((await read(who, `${BASE}/exports/${id}`)).json());
    return done;
  };

  it('is_made_for_a_company_that_was_given_the_minutes', async () => {
    const id = await issuedBy(consultant, 'FILE');
    await decide(approver, await openStepOf(id));
    for (const who of [consultant, contractor]) {
      expect(await exportOf(who, id)).toMatchObject({ status: 'succeeded' });
    }
  });

  it('is_not_made_for_a_company_that_was_not_given_them', async () => {
    const id = await issuedBy(consultant, 'NOFI');
    expect(await exportOf(outsider, id)).toMatchObject({
      status: 'failed',
      failureCode: 'EXPORT_ACCESS_LOST',
    });
  });
});
