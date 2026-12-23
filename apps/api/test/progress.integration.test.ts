import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProgressApp } from './support/progress-app.js';
import { ProgressCommandError } from '../src/modules/progress/progress.errors.js';
import {
  BARE_NODE,
  LEAVES,
  LOCATION,
  ORG,
  OTHER_PROJECT,
  PEOPLE,
  PROJECT,
  ROOT_NODE,
  TENANT,
} from './support/progress-scenario.js';

/**
 * The progress commands through the real routes (see `support/progress-app.ts` for what is real).
 */
let harness: Awaited<ReturnType<typeof startProgressApp>>;
let postgres: typeof harness.postgres;
let gate: typeof harness.gate;
let post: typeof harness.post;
let claim: typeof harness.claim;
let decide: typeof harness.decide;
let versionOf: typeof harness.versionOf;
let entered: typeof harness.entered;
let scalar: typeof harness.scalar;
let current: typeof harness.current;
let count: typeof harness.count;

beforeAll(async () => {
  harness = await startProgressApp();
  ({ postgres, gate, post, claim, decide, versionOf, entered, scalar, current, count } = harness);
}, 120_000);

afterAll(async () => {
  await harness.stop();
});

const concrete = (quantityMilli: number, asOfDate: string, extra: object = {}) => ({
  wbsNodeId: LEAVES.concrete.id,
  asOfDate,
  quantityMilli,
  ...extra,
});

const participantStatus = (organisationId: string, status: string) =>
  postgres.adminPool.query(
    'update participants set status = $2 where organisation_id = $1 and project_id = $3',
    [organisationId, status, PROJECT],
  );

describe('recording and verifying a claim', () => {
  it('stores the claim, then certifies it, with audit and outbox rows', async () => {
    const response = await claim('engineer', concrete(50_000, '2026-01-10'));

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({ claimedBp: 5000, isCorrection: false, warnings: [] });
    expect(await current(LEAVES.concrete.id)).toEqual({
      claimed_ppm: 500_000,
      certified_ppm: null,
    });
    expect(
      await scalar<string>(
        `select actual_start::text as value from wbs_progress_config where wbs_node_id = $1`,
        [LEAVES.concrete.id],
      ),
    ).toBe('2026-01-10');

    const { id } = response.json<{ id: string }>();
    const decision = await decide('resident', id, { status: 'accepted' });

    expect(decision.statusCode, decision.body).toBe(201);
    expect(decision.json()).toMatchObject({ verifiedBp: 5000, certifiedBp: 5000 });
    expect((await current(LEAVES.concrete.id))?.certified_ppm).toBe(500_000);
    const events = await postgres.adminPool.query<{ event_type: string }>(
      `select event_type from outbox_event where aggregate_id = $1 order by aggregate_version`,
      [LEAVES.concrete.id],
    );
    expect(events.rows.map((row) => row.event_type)).toEqual([
      'progress.entry_recorded.v1',
      'progress.node_certified.v1',
    ]);
    expect(
      await scalar<number>(
        `select count(*)::int as value from audit_event where action like 'progress.%'`,
      ),
    ).toBe(2);
  });

  it('replays a repeated command without a second row', async () => {
    const key = randomUUID();
    const first = await claim('engineer', concrete(52_000, '2026-01-11'), key);
    const before = await count('progress_entry');

    const again = await claim('engineer', concrete(52_000, '2026-01-11'), key);

    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(await count('progress_entry')).toBe(before);
  });

  it('claim_below_certified_is_rejected unless a reason is given', async () => {
    const refused = await claim('engineer', concrete(40_000, '2026-01-12'));
    expect(refused.json()).toMatchObject({ status: 422, code: 'PROGRESS_CLAIM_BELOW_CERTIFIED' });

    const corrected = await claim(
      'engineer',
      concrete(40_000, '2026-01-12', { correctionReason: 'Re-measured on site' }),
    );
    expect(corrected.json()).toMatchObject({ claimedBp: 4000, isCorrection: true });
    expect((await current(LEAVES.concrete.id))?.certified_ppm).toBe(500_000);
  });

  it('a decision on an older entry never replaces the certified value of a newer one', async () => {
    const older = await entered('engineer', concrete(60_000, '2026-02-01'));
    const newer = await entered('engineer', concrete(70_000, '2026-02-02'));
    await decide('resident', newer, { status: 'accepted' });

    const late = await decide('resident', older, { status: 'accepted' });

    expect(late.json()).toMatchObject({ verifiedBp: 6000, certifiedBp: 7000 });
  });

  it('a rejection needs a comment and leaves the certified value', async () => {
    const id = await entered('engineer', concrete(80_000, '2026-02-03'));

    const silent = await decide('resident', id, { status: 'rejected' });
    expect(silent.json()).toMatchObject({ code: 'PROGRESS_VERIFICATION_COMMENT_REQUIRED' });

    const rejected = await decide('resident', id, { status: 'rejected', comment: 'Not placed' });
    expect(rejected.json()).toMatchObject({ verifiedBp: null, certifiedBp: 7000 });
  });

  it('an adjustment certifies the consultant value', async () => {
    const id = await entered('engineer', concrete(90_000, '2026-02-04'));

    const adjusted = await decide('resident', id, {
      status: 'adjusted',
      quantityMilli: 75_000,
      comment: 'Level 3 not poured',
    });

    expect(adjusted.json()).toMatchObject({ verifiedBp: 7500, certifiedBp: 7500 });
  });

  it('the second of two decisions on one version is told the leaf changed', async () => {
    const id = await entered('engineer', concrete(90_500, '2026-02-04'));
    const seen = await versionOf(id);

    const first = await decide('resident', id, { status: 'accepted' }, seen);
    const second = await decide(
      'secondResident',
      id,
      { status: 'rejected', comment: 'Not placed' },
      seen,
    );

    expect(first.statusCode, first.body).toBe(201);
    expect(first.headers.etag).toBe(`"${String(seen + 1)}"`);
    expect(second.json()).toMatchObject({ status: 409, code: 'STALE_VERSION' });
  });

  it('a decision without If-Match is refused', async () => {
    const id = await entered('engineer', concrete(90_600, '2026-02-04'));

    const response = await decide('resident', id, { status: 'accepted' }, null);

    expect(response.json()).toMatchObject({ status: 428, code: 'PRECONDITION_REQUIRED' });
  });

  it('a claim replaced by a correction can be rejected but never certified', async () => {
    const replaced = await entered('engineer', concrete(95_000, '2026-02-04'));
    await entered(
      'engineer',
      concrete(91_000, '2026-02-04', { correctionReason: 'Counted one bay twice' }),
    );

    const accepted = await decide('resident', replaced, { status: 'accepted' });
    const adjusted = await decide('resident', replaced, {
      status: 'adjusted',
      quantityMilli: 80_000,
      comment: 'Less',
    });
    const rejected = await decide('resident', replaced, {
      status: 'rejected',
      comment: 'Replaced',
    });

    expect(accepted.json()).toMatchObject({ status: 422, code: 'PROGRESS_CLAIM_SUPERSEDED' });
    expect(adjusted.json()).toMatchObject({ code: 'PROGRESS_CLAIM_SUPERSEDED' });
    expect(rejected.statusCode, rejected.body).toBe(201);
  });

  it('refuses a date before 2000', async () => {
    const response = await claim('engineer', concrete(1000, '1999-12-31'));

    expect(response.statusCode).toBe(400);
  });

  it('refuses money in the free text', async () => {
    const response = await claim(
      'engineer',
      concrete(91_000, '2026-02-05', { correctionReason: 'Paid AED 5,000 to the crew' }),
    );

    expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
  });

  it('refuses a future date, a wrong measure and steps out of order', async () => {
    const future = await claim('engineer', concrete(1000, '2999-01-01'));
    const wrong = await claim('engineer', {
      wbsNodeId: LEAVES.concrete.id,
      asOfDate: '2026-02-06',
      manualBp: 100,
    });
    const order = await claim('engineer', {
      wbsNodeId: LEAVES.steps.id,
      asOfDate: '2026-02-06',
      stepsDone: [2],
    });

    expect(future.statusCode).toBe(400);
    expect(wrong.statusCode).toBe(400);
    expect(order.json()).toMatchObject({ code: 'PROGRESS_STEP_ORDER_INVALID' });
  });

  it('a blocked hold point names the releasing party and stores nothing', async () => {
    gate.check.mockRejectedValueOnce(
      new ProgressCommandError('holdPointBlocked', 'A hold point is not released.', {
        clientParams: { holdPoint: 'HP-2', releasingParty: 'supervision_consultant' },
      }),
    );
    const before = await count('progress_entry');

    const response = await claim('engineer', {
      wbsNodeId: LEAVES.steps.id,
      asOfDate: '2026-02-06',
      stepsDone: [1],
    });

    expect(response.json()).toMatchObject({
      code: 'PROGRESS_HOLD_POINT_BLOCKED',
      params: { holdPoint: 'HP-2', releasingParty: 'supervision_consultant' },
    });
    expect(await count('progress_entry')).toBe(before);
    expect(await current(LEAVES.steps.id)).toBeUndefined();
  });
});

describe('which node takes a claim', () => {
  it.each([
    ['a node with children', ROOT_NODE, 'PROGRESS_NODE_NOT_LEAF'],
    ['a leaf without a method', BARE_NODE, 'PROGRESS_NODE_NOT_CONFIGURED'],
    ['an unknown node', randomUUID(), 'REFERENCE_INVALID'],
  ])('refuses %s', async (_name, wbsNodeId, code) => {
    // A node without configuration has no discipline or location, so only a role without those
    // limits can see it at all.
    const response = await claim('manager', { wbsNodeId, asOfDate: '2026-01-10', manualBp: 1 });

    expect(response.json()).toMatchObject({ status: 422, code });
  });
});

describe('who may do what', () => {
  it('the enterer may not verify their own claim, in the service and in the database', async () => {
    const resident = PEOPLE.resident.userId;
    const id = await entered('engineer', concrete(92_000, '2026-02-07'));
    await postgres.adminPool.query('alter table progress_entry disable trigger user');
    await postgres.adminPool.query('update progress_entry set claimed_by = $2 where id = $1', [
      id,
      resident,
    ]);
    await postgres.adminPool.query('alter table progress_entry enable trigger user');

    const response = await decide('resident', id, { status: 'accepted' });
    expect(response.json()).toMatchObject({ status: 422, code: 'SEGREGATION_OF_DUTIES' });

    await expect(
      postgres.adminPool.query(
        `insert into progress_verification
           (tenant_id, project_id, entry_id, wbs_node_id, status, verified_ppm, verified_by,
            verified_by_org_id)
         values ($1, $2, $3, $4, 'accepted', 1, $5, $6)`,
        [TENANT, PROJECT, id, LEAVES.concrete.id, resident, ORG.consultant],
      ),
    ).rejects.toMatchObject({ constraint: 'progress_verification_not_maker' });

    const other = await decide('secondResident', id, { status: 'accepted' });
    expect(other.statusCode, other.body).toBe(201);
  });

  it('nobody of the claimant organisation may verify, whoever entered the claim', async () => {
    const id = await entered('engineer', concrete(92_500, '2026-02-07'));
    await postgres.adminPool.query('alter table progress_entry disable trigger user');
    await postgres.adminPool.query(
      'update progress_entry set claimed_by_org_id = $2 where id = $1',
      [id, ORG.consultant],
    );
    await postgres.adminPool.query('alter table progress_entry enable trigger user');

    const response = await decide('resident', id, { status: 'accepted' });

    expect(response.json()).toMatchObject({ status: 422, code: 'SEGREGATION_OF_DUTIES' });
  });

  it('the client sees progress but may not enter or verify it', async () => {
    const entry = await claim('client', concrete(1000, '2026-02-08'));
    const id = await entered('engineer', concrete(92_800, '2026-02-08'));
    const verification = await decide('client', id, { status: 'accepted' });

    expect(entry.statusCode).toBe(403);
    expect(verification.statusCode, verification.body).toBe(403);
  });

  it('a contractor may not verify', async () => {
    const id = await entered('engineer', concrete(93_000, '2026-02-08'));

    const response = await decide('manager', id, { status: 'accepted' });

    expect(response.statusCode).toBe(403);
  });

  it('a site engineer of another company cannot reach a leaf that is not theirs', async () => {
    const before = await count('progress_entry');

    const response = await claim('secondEngineer', concrete(95_000, '2026-02-09'));

    expect(response.json()).toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
    expect(await count('progress_entry')).toBe(before);
  });

  // The same answer as for a site engineer: a leaf outside the caller's own company is not there.
  it('the project manager of another contractor cannot claim on the main contractor’s package', async () => {
    const before = await count('progress_entry');

    const response = await claim('secondManager', concrete(95_000, '2026-02-09'));

    expect(response.json()).toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
    expect(await count('progress_entry')).toBe(before);
  });

  it('the main contractor acts for a record-only subcontractor, and nobody else does', async () => {
    const payload = { wbsNodeId: LEAVES.subcontracted.id, asOfDate: '2026-02-09', manualBp: 2500 };

    const outsider = await claim('secondEngineer', payload);
    const main = await claim('engineer', payload);

    expect(outsider.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect(main.statusCode, main.body).toBe(201);
  });

  it.each([
    ['discipline', `discipline = 'mechanical'`, `discipline = 'civil'`],
    ['location', 'lbs_node_id = null', `lbs_node_id = '${LOCATION}'`],
  ])('a leaf outside the role %s is hidden', async (_limit, change, restore) => {
    const update = (set: string) =>
      postgres.adminPool.query(`update wbs_progress_config set ${set} where wbs_node_id = $1`, [
        LEAVES.concrete.id,
      ]);
    await update(change);

    const response = await claim('engineer', concrete(95_000, '2026-02-09'));

    expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    await update(restore);
  });

  it('a suspended party writes nothing', async () => {
    await participantStatus(ORG.main, 'suspended');
    const before = await count('progress_entry');

    const response = await claim('engineer', concrete(96_000, '2026-02-10'));

    expect(response.statusCode).toBe(403);
    expect(await count('progress_entry')).toBe(before);
    await participantStatus(ORG.main, 'active');
  });

  it('a removed party gets "not found"', async () => {
    await participantStatus(ORG.consultant, 'removed');
    const id = await scalar<string>('select id as value from progress_entry limit 1');

    const response = await decide('resident', id, { status: 'accepted' }, 1);

    expect(response.statusCode).toBe(404);
    await participantStatus(ORG.consultant, 'active');
  });

  it('an entry of one project is not found through another', async () => {
    const id = await scalar<string>('select id as value from progress_entry limit 1');

    const response = await post(
      'resident',
      `/api/v1/projects/${OTHER_PROJECT}/progress/entries/${id}/verifications`,
      { status: 'accepted' },
    );

    expect(response.statusCode).toBe(404);
  });
});
