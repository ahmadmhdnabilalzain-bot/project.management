import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { refreshState } from '../src/modules/hse-training/induction-state.consumer.js';
import { InductionService } from '../src/modules/hse-training/induction.service.js';
import {
  inductionResults,
  personInductionStates,
  tbtAttendance,
} from '../src/modules/hse-training/training.schema.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { Database } from '../src/platform/database/database.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import {
  CONFLICT,
  consultant,
  CREATED,
  deliver,
  FORBIDDEN,
  fixture,
  foreman,
  HELD,
  INVALID,
  listed,
  officer,
  OK,
  ownWorkers,
  planInduction,
  planTalk,
  post,
  rival,
  rivalWorker,
  type Seat,
  standings,
  useTrainingScene,
  VALID_UNTIL,
} from './support/hse-training-scene.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

/** Inductions and the state built from them, as each party through its signed-in session. */
useTrainingScene();

const [first = '', second = ''] = ownWorkers;
const path = (id: string) => `/induction-sessions/${id}`;
const record = (who: Seat, id: string, workerId: string, result: string) =>
  post(who, `${path(id)}/results`, { results: [{ workerId, result }] });
interface Row {
  readonly id: string;
  readonly result: string;
  readonly correctsId: string | null;
  readonly reason: string | null;
}
const scopeOf = (who: Seat) => ({
  tenantId: TENANT_A,
  projectId: PROJECT_A1,
  partyOrgId: who.organisationId,
});
const inducted = async (workerId: string, at?: string) =>
  (await standings(officer, ownWorkers, at)).get(workerId)?.inducted;

describe('inductions', () => {
  it('fills the state from the event, for the holder alone, and twice over', async () => {
    const session = await planInduction(officer);
    expect((await record(officer, session.id, first, 'passed')).statusCode).toBe(OK);
    expect((await record(officer, session.id, second, 'failed')).statusCode).toBe(OK);

    expect(await standings(officer, ownWorkers)).toEqual(new Map());
    await deliver();
    await deliver();

    const held = await standings(officer, ownWorkers);
    expect(held.get(first)).toEqual({ inducted: true, validUntil: VALID_UNTIL });
    expect(held.get(second)).toEqual({ inducted: false, validUntil: null });
    expect(await standings(rival, ownWorkers)).toEqual(new Map());
    expect(await standings(consultant, ownWorkers)).toEqual(new Map());
    expect(await listed(officer, `${path(session.id)}/results`)).toHaveLength(2);
    expect(await listed(rival, `${path(session.id)}/results`)).toEqual([]);
  });

  it('lets the latest pass or fail count, and a mere attendance change nothing', async () => {
    const attended = await planInduction(officer);
    await record(officer, attended.id, first, 'attended');
    await deliver();
    expect(await inducted(first)).toBe(true);

    const failed = await planInduction(officer);
    await record(officer, failed.id, first, 'failed');
    await deliver();
    expect(await inducted(first)).toBe(false);
  });

  it('refuses changes to a closed session, and takes a correction with its reason', async () => {
    const session = await planInduction(officer);
    expect((await post(officer, `${path(session.id)}/close`)).statusCode).toBe(INVALID);
    await record(officer, session.id, first, 'failed');
    const closed = await post(officer, `${path(session.id)}/close`);
    expect(closed.json()).toMatchObject({ status: 'closed' });

    const late = await record(officer, session.id, second, 'passed');
    expect(late.statusCode).toBe(CONFLICT);
    expect(late.json()).toMatchObject({ code: 'INDUCTION_SESSION_CLOSED' });

    const [entry] = await listed<Row>(officer, `${path(session.id)}/results`);
    const correct = (id: string, body: object) =>
      post(officer, `${path(session.id)}/results/${id}/corrections`, body);
    // A correction without its reason is not a request.
    expect((await correct(entry?.id ?? '', { result: 'passed' })).statusCode).toBe(400);
    const body = { result: 'passed', reason: 'Marked on the wrong line of the sheet.' };
    const fixed = await correct(entry?.id ?? '', body);
    expect(fixed.statusCode, fixed.body).toBe(CREATED);
    expect((await correct(entry?.id ?? '', body)).statusCode).toBe(CONFLICT);
    expect((await correct(randomUUID(), body)).statusCode).toBe(404);
    await deliver();

    expect(await inducted(first)).toBe(true);
    const rows = await listed<Row>(officer, `${path(session.id)}/results`);
    expect(rows.map((row) => [row.result, row.correctsId])).toEqual(
      expect.arrayContaining([
        ['failed', null],
        ['passed', entry?.id],
      ]),
    );
  });

  it('drops a corrected pass, also when the correction is no pass or fail', async () => {
    const session = await planInduction(officer);
    await record(officer, session.id, second, 'passed');
    await deliver();
    expect(await inducted(second)).toBe(true);

    const [entry] = await listed<Row>(officer, `${path(session.id)}/results`);
    const body = { result: 'attended', reason: 'Did not sit the test.' };
    await post(officer, `${path(session.id)}/results/${entry?.id ?? ''}/corrections`, body);
    await deliver();

    expect(await inducted(second)).toBe(false);
  });

  it('counts an induction no longer once it has run out', async () => {
    expect(await inducted(first, '2027-01-05T08:00:00Z')).toBe(true);
    expect(await inducted(first, '2027-01-06T08:00:00Z')).toBe(false);
    await fixture.database.withScope(scopeOf(officer), (tx) =>
      refreshState(
        { grants: new RecordGrantService(new AuditWriter()) },
        tx,
        stateOf(first),
        new Date('2027-01-06T08:00:00Z'),
      ),
    );
    const { rows } = await fixture.postgres.adminPool.query<{ ok: boolean }>(
      `select ok from person_induction_state where worker_id = $1`,
      [first],
    );
    expect(rows).toEqual([{ ok: false }]);
  });

  it('lets the foreman record only the session they present', async () => {
    const theirs = await planInduction(officer);
    expect((await record(foreman, theirs.id, first, 'passed')).statusCode).toBe(FORBIDDEN);
    const presented = await post(officer, '/induction-sessions', {
      language: 'en',
      heldOn: HELD,
      contentVersion: 1,
      validForDays: 30,
      presenterUserId: foreman.userId,
    });
    const { id } = presented.json<{ id: string }>();
    const own = await record(foreman, id, first, 'attended');
    expect(own.statusCode, own.body).toBe(OK);

    // Correcting is not recording: not even in the presenter's own session.
    const [entry] = await listed<Row>(officer, `${path(id)}/results`);
    const correction = await post(foreman, `${path(id)}/results/${entry?.id ?? ''}/corrections`, {
      result: 'passed',
      reason: 'Because',
    });
    expect(correction.statusCode, correction.body).toBe(FORBIDDEN);
  });
});

const stateOf = (workerId: string) => ({
  tenantId: TENANT_A,
  projectId: PROJECT_A1,
  holderOrgId: officer.organisationId,
  employerOrgId: officer.organisationId,
  workerId,
});

describe('who may read and write a worker’s record', () => {
  const grantToRival = async (recordType: string, table: string) => {
    const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
      `select id from ${table} where owner_org_id = $1 limit 1`,
      [officer.organisationId],
    );
    expect(rows).toHaveLength(1);
    const recordId = rows[0]?.id ?? '';
    await fixture.database.withScope(scopeOf(officer), (tx) =>
      new RecordGrantService(new AuditWriter()).grant(tx, officer, {
        recordType,
        recordId,
        orgId: rival.organisationId,
        grantRole: 'reviewer',
      }),
    );
    return recordId;
  };

  it.each([
    ['tbt_attendance', 'tbt_attendance', tbtAttendance],
    ['induction_result', 'induction_results', inductionResults],
    ['person_induction_state', 'person_induction_state', personInductionStates],
  ] as const)(
    'shows a %s row to the holder only, whatever grants exist',
    async (type, name, table) => {
      if (type === 'tbt_attendance') {
        const talk = await planTalk(officer);
        await post(officer, `/tbt-sessions/${talk.id}/attendance`, { workerIds: [first] });
      }
      const id = await grantToRival(type, name);
      const seen = await fixture.database.withScope(scopeOf(rival), (tx) =>
        tx.select({ id: table.id }).from(table).where(eq(table.id, id)),
      );
      expect(seen).toEqual([]);
    },
  );

  it('lets nobody but the owner of a session record in it', async () => {
    const session = await planInduction(officer);
    const service = new InductionService({
      database: fixture.database,
      audit: new AuditWriter(),
      grants: new RecordGrantService(new AuditWriter()),
      numbering: { allocateNumber: () => Promise.reject(new Error('not used')) },
      outbox: { emit: () => Promise.reject(new Error('not used')) },
    });
    const caller = { tenantId: TENANT_A, userId: rival.userId, orgId: rival.organisationId };
    await expect(
      fixture.database.withScope(scopeOf(rival), (tx) =>
        service.recordResultsIn(tx, caller, PROJECT_A1, session.id, {
          results: [{ workerId: rivalWorker, result: 'passed' }],
        }),
      ),
    ).rejects.toMatchObject({ reason: 'SESSION_NOT_FOUND' });
    // The database says the same of a row written in the owner's name.
    await expect(
      fixture.database.withScope(scopeOf(rival), (tx) =>
        tx.insert(inductionResults).values({
          id: randomUUID(),
          tenantId: TENANT_A,
          projectId: PROJECT_A1,
          ownerOrgId: officer.organisationId,
          sessionId: session.id,
          workerId: first,
          employerOrgId: officer.organisationId,
          result: 'failed',
          recordedBy: rival.userId,
        }),
      ),
    ).rejects.toThrow();
  });

  it('builds the state from the holder’s own results only, even without row security', async () => {
    const theirs = await planInduction(rival);
    const unguarded = new Database(fixture.postgres.adminPool, 10_000, {
      requireRestrictedRole: false,
    });
    // Another company's "failed" for the same worker, which only row security would otherwise hide.
    const foreign = randomUUID();
    await unguarded.withScope(scopeOf(rival), async (tx) => {
      await tx.insert(inductionResults).values({
        id: foreign,
        tenantId: TENANT_A,
        projectId: PROJECT_A1,
        ownerOrgId: rival.organisationId,
        sessionId: theirs.id,
        workerId: first,
        employerOrgId: rival.organisationId,
        result: 'failed',
        recordedBy: rival.userId,
      });
      await new RecordGrantService(new AuditWriter()).grant(tx, rival, {
        recordType: 'induction_result',
        recordId: foreign,
        orgId: rival.organisationId,
        grantRole: 'originator',
      });
    });
    const before = await inducted(first);
    await unguarded.withScope(scopeOf(officer), (tx) =>
      refreshState(
        { grants: new RecordGrantService(new AuditWriter()) },
        tx,
        stateOf(first),
        new Date('2026-06-01T08:00:00Z'),
      ),
    );
    expect(before).toBe(true);
    expect(await inducted(first)).toBe(true);
  });
});
