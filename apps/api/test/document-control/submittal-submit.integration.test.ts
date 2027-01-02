import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SubmittalCommands } from '../../src/modules/document-control/submittals/submittal.commands.js';
import { IdempotencyService } from '../../src/platform/idempotency/index.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  actors,
  draft,
  engine,
  everything,
  type FileStatus,
  fixture,
  seat,
  seen,
  unseat,
  send,
  service,
  silent,
  startSubmitFixture,
  users,
  workflow,
} from './submittal-submit.fixture.js';

const STALE_VERSION = 7;
const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;

beforeAll(startSubmitFixture);

afterAll(async () => {
  await fixture.stop();
});

describe('sending a submittal for review', () => {
  it('numbers it, opens the contractor check and shows it to nobody outside yet', async () => {
    const { submittalId, revisionId } = await draft();

    const sent = await send(submittalId);

    // Series, project code and sequence: matches 'SUB-AAA1-0001', not 'SUB-0001'.
    expect(sent.ref).toMatch(/^SUB-AAA1-\d{4}$/);
    expect(sent.state).toBe('in_review');
    const step = await fixture.postgres.adminPool.query(
      `select s.step_key, s.status from workflow_step_all s
         join submittal_revisions r on r.workflow_instance_id = s.instance_id
        where r.id = $1 and s.status = 'open'`,
      [revisionId],
    );
    expect(step.rows).toEqual([{ step_key: 'contractorCheck', status: 'open' }]);
    await expect(seen(IDS.consultant, submittalId)).resolves.toBe(0);
    await expect(seen(IDS.client, submittalId)).resolves.toBe(0);
  });

  it('keeps with the instance which company takes each step', async () => {
    const { submittalId, revisionId } = await draft();

    await send(submittalId);

    const facts = await fixture.postgres.adminPool.query<{ facts_public: unknown }>(
      `select i.facts_public from workflow_instance_all i
         join submittal_revisions r on r.workflow_instance_id = i.id where r.id = $1`,
      [revisionId],
    );
    expect(facts.rows[0]?.facts_public).toEqual({
      submittalId,
      contractorOrg: IDS.contractor,
      consultantOrg: IDS.consultant,
    });
  });

  it('names every missing field and file role at once, and sends nothing', async () => {
    const { submittalId, file } = await draft({ bare: true });
    const unnamed = await file(null);

    await expect(send(submittalId)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      status: HTTP_BAD_REQUEST,
      fieldErrors: expect.arrayContaining(
        [
          'disciplineCode',
          'specSection',
          'countryOfOrigin',
          'datasheet',
          'compliance_statement',
        ].map(
          (field) =>
            expect.objectContaining({ path: expect.stringContaining(field) as string }) as unknown,
        ),
      ) as unknown,
    });
    await expect(send(submittalId)).rejects.toMatchObject({
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ path: `files.${unnamed}` }),
      ]) as unknown,
    });
  });

  it('takes one drawing file on a shop drawing, and names the field when there are more', async () => {
    const { submittalId, file } = await draft({ kind: 'shop_drawing' });
    const second = await file('primary');

    await expect(send(submittalId)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      status: HTTP_BAD_REQUEST,
      fieldErrors: [{ path: 'files.primary' }],
    });
    await fixture.postgres.adminPool.query(
      `update submittal_files set role = 'supporting' where attachment_id = $1`,
      [second],
    );
    await expect(send(submittalId)).resolves.toMatchObject({ kind: 'shop_drawing' });
  });

  it.each<FileStatus>(['pending_upload', 'quarantined', 'scan_failed', 'infected'])(
    'waits for a file that is %s',
    async (status) => {
      const { submittalId, file } = await draft();
      await file('supporting', status);

      await expect(send(submittalId)).rejects.toMatchObject({
        code: 'SUBMITTAL_FILES_NOT_READY',
      });
    },
  );

  it('refuses a stale version and a second send', async () => {
    const { submittalId } = await draft();

    await expect(send(submittalId, 'engineer', STALE_VERSION)).rejects.toMatchObject({
      status: HTTP_CONFLICT,
    });
    const sent = await send(submittalId);
    await expect(send(submittalId, 'engineer', sent.rowVersion)).rejects.toMatchObject({
      code: 'RECORD_STATE_INVALID',
    });
  });

  it('refuses while a step would have nobody but the sender', async () => {
    const { submittalId } = await draft();
    const seats = `update project_members set deleted_at = case when $2 then now() end
      where user_id = $1`;
    await fixture.postgres.adminPool.query(seats, [users.resident, true]);
    try {
      await expect(send(submittalId)).rejects.toMatchObject({
        code: 'SUBMITTAL_NO_REVIEWER',
        // The company, then the right: matches 'Consultant has nobody … "submittal:review"'.
        message: expect.stringMatching(
          /Consultant .*"submittal:approve" or "submittal:reject"/,
        ) as string,
      });
      await expect(send(submittalId, 'checker')).rejects.toMatchObject({
        code: 'SUBMITTAL_NO_REVIEWER',
      });
    } finally {
      await fixture.postgres.adminPool.query(seats, [users.resident, false]);
    }
    const left = await fixture.postgres.adminPool.query<{ ref: string | null }>(
      `select ref from submittals where id = $1`,
      [submittalId],
    );
    expect(left.rows[0]?.ref).toBeNull();
  });

  it('refuses while the only person who could review it later is one of its makers', async () => {
    const { submittalId, revisionId } = await draft();
    // The consultant's only reviewer has worked on it. The check is the contractor's, so only
    // the send itself can see that the review after it would have nobody.
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`
        update submittal_revisions set contributor_ids = array[${users.resident}]::uuid[]
         where id = ${revisionId}`),
    );

    await expect(send(submittalId, 'engineer', 2)).rejects.toMatchObject({
      code: 'SUBMITTAL_NO_REVIEWER',
      message: expect.stringMatching(/Consultant .*"submittal:approve"/) as string,
    });
  });

  it('refuses the only person who could check what they sent themselves', async () => {
    const { submittalId } = await draft();

    await expect(send(submittalId, 'checker')).rejects.toMatchObject({
      code: 'SUBMITTAL_NO_REVIEWER',
      message: expect.stringContaining('submittal:check') as string,
    });
  });

  it('counts whoever prepared it as a maker, though another person sends it', async () => {
    const { submittalId } = await draft({ preparedBy: 'checker' });

    // The checker is the only one who could check, and may not check their own draft.
    await expect(send(submittalId, 'engineer', 2)).rejects.toMatchObject({
      code: 'SUBMITTAL_NO_REVIEWER',
    });
  });

  it('names the sender as submitter and keeps the preparer among the makers', async () => {
    const { submittalId, revisionId } = await draft({ preparedBy: 'developer' });

    await send(submittalId, 'engineer', 2);

    const makers = await fixture.postgres.adminPool.query<{ ids: string[]; sender: string }>(
      `select r.contributor_ids as ids, i.submitter_id as sender from workflow_instance_all i
         join submittal_revisions r on r.workflow_instance_id = i.id where r.id = $1`,
      [revisionId],
    );
    expect(makers.rows[0]?.ids).toContain(users.developer);
    expect(makers.rows[0]?.sender).toBe(users.engineer);
  });

  it('records no decision of somebody who had a hand in it, even if the step named them', async () => {
    const { submittalId, revisionId } = await draft();
    await send(submittalId);
    const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
      `select workflow_instance_id as id from submittal_revisions where id = $1`,
      [revisionId],
    );
    const decided = fixture.asParty(IDS.contractor, (tx) =>
      workflow.onStepDecided(tx, {
        record: { type: 'submittal', id: submittalId },
        instanceId: rows[0]?.id ?? '',
        cycle: 1,
        step: { id: randomUUID(), outcome: null } as never,
        decisions: [],
        group: null,
        cause: { kind: 'person', userId: users.engineer, organisationId: IDS.contractor },
      }),
    );

    await expect(decided).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  type Draft = Awaited<ReturnType<typeof draft>>;
  /** Ways the checker can have had a hand in a draft that somebody else then sends. */
  const PREPARED_BY_CHECKER: readonly [string, (made: Draft) => Promise<unknown>, number][] = [
    [
      'edited the text',
      ({ revisionId }) =>
        fixture.asParty(IDS.contractor, (tx) =>
          tx.execute(sql`
            update submittal_revisions set title_en = 'Stone, revised',
              updated_by = ${users.checker}
             where id = ${revisionId}`),
        ),
      //
      2,
    ],
    ['uploaded a file', ({ file }) => file('supporting', 'clean', 'checker'), 2],
  ];

  it.each(PREPARED_BY_CHECKER)(
    'lets no checker who %s decide on it',
    async (_, takePart, version) => {
      const made = await draft();
      const { submittalId, revisionId } = made;
      await takePart(made);
      // A second person who may check: without one, the send itself is refused. Their part
      // moved the draft on to version 2.
      await expect(send(submittalId, 'engineer', version)).rejects.toMatchObject({
        code: 'SUBMITTAL_NO_REVIEWER',
      });
      await seat('manager');
      await send(submittalId, 'engineer', version);
      const open = await fixture.postgres.adminPool.query<{
        id: string;
        instance_id: string;
        row_version: number;
        candidates: { userId: string }[];
      }>(
        `select s.id, s.instance_id, s.row_version, s.candidates from workflow_step_all s
         join submittal_revisions r on r.workflow_instance_id = s.instance_id
        where r.id = $1 and s.status = 'open'`,
        [revisionId],
      );
      const [step] = open.rows;
      // The step is not offered to somebody it would refuse.
      expect(step?.candidates.map((candidate) => candidate.userId)).toEqual([users.manager]);
      const approve = (who: 'checker' | 'manager') =>
        fixture.database.withScope(
          {
            tenantId: IDS.tenantA,
            projectId: IDS.projectA1,
            partyOrgId: actors[who].organisationId,
            participantId: actors[who].participantId,
          },
          (tx) =>
            engine.decide(tx, {
              actor: actors[who],
              instanceId: step?.instance_id ?? '',
              stepId: step?.id ?? '',
              outcome: 'approved',
              expectedStepRowVersion: Number(step?.row_version),
            }),
        );

      await expect(approve('checker')).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(approve('manager')).resolves.toBeDefined();
      await unseat('manager');
      // The consultant is shown it only now that their step is open.
      await expect(seen(IDS.consultant, submittalId)).resolves.toBe(1);
    },
  );

  it('answers a retried send with the first answer, and issues one number', async () => {
    const { submittalId } = await draft();
    const actor = actors.engineer;
    const commands = new SubmittalCommands(
      { createIn: () => Promise.reject(new Error('Nothing is created here.')) },
      new IdempotencyService(fixture.database, silent),
      service,
      {
        assertMay: () => Promise.reject(new Error('Nothing else is asked here.')),
        recallIn: () => Promise.reject(new Error('Nothing else is asked here.')),
        withdrawIn: () => Promise.reject(new Error('Nothing else is asked here.')),
        startRevisionIn: () => Promise.reject(new Error('Nothing else is asked here.')),
      },
      { askAgain: () => Promise.resolve() },
      { forSubmit: () => Promise.resolve({ assertStands: () => undefined }) },
    );
    const request = {
      caller: { tenantId: IDS.tenantA, userId: actor.userId, orgId: actor.organisationId },
      scope: {
        tenantId: IDS.tenantA,
        projectId: IDS.projectA1,
        partyOrgId: actor.organisationId,
        participantId: actor.participantId,
      },
      projectId: IDS.projectA1,
      submittalId,
      access: everything,
      keyHeader: `"${randomUUID()}"`,
      ifMatch: '"1"',
    };

    const first = await commands.submit(request);
    const again = await commands.submit(request);

    expect(again.body).toEqual(first.body);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(first.body.ref).toBe(again.body.ref);
    await expect(
      commands.submit({ ...request, access: { ...everything, maySubmit: () => false } }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
