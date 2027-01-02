/**
 * Switching a check off (design ai-review-hints 9.3 and 9.4), with real sessions: the host
 * administrator's choice, the installation's own verdicts, and who may touch neither.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  as,
  ask,
  base,
  database,
  deliver,
  draft,
  get,
  headers,
  run,
  startHintWorld,
  stopHintWorld,
  switchOn,
  TENANT,
  who,
} from './hint-run.fixture.js';
import { deliverCheckNotices } from './hint-check-notices.fixture.js';
import { AuditWriter } from '../../../src/platform/audit/audit-writer.js';
import { Outbox } from '../../../src/platform/events/outbox.js';
import {
  switchOffOnFeedback,
  tallyVerdict,
} from '../../../src/modules/hints/monitoring/check-states.js';

beforeAll(async () => {
  await startHintWorld();
  await switchOn();
});
afterAll(stopHintWorld);
beforeEach(async () => {
  await run('delete from ai_hint_check_states where tenant_id = $1', [TENANT]);
  await run('delete from ai_hint_check_verdicts where tenant_id = $1', [TENANT]);
});

const CHECKS = '/api/v1/ai-settings/hints/checks';

interface Check {
  readonly checkId: string;
  readonly state: string;
  readonly reason: string | null;
}

const put = async (name: string, checkId: string, state: string) =>
  (await as(name)).request('PUT', `${CHECKS}/${checkId}`, headers, undefined, { state });

const check = async (checkId: string): Promise<Check | undefined> =>
  (await get('administrator', CHECKS))
    .json<{ data: Check[] }>()
    .data.find((row) => row.checkId === checkId);

/** A hint of the contractor on a fresh draft, or nothing when the checks find nothing. */
async function hintOnADraft(): Promise<{ id: string; checkId: string } | undefined> {
  const revisionId = await draft(who('consultant').organisationId);
  const asked = await ask('contractor', revisionId);
  expect(asked.statusCode, asked.body).toBe(200);
  await deliver(asked.json<{ data: { id: string }[] }>().data[0]?.id ?? '');
  const list = await get('contractor', `${base}/ai-hints?submittalRevisionId=${revisionId}`);
  return list.json<{ data: { id: string; checkId: string }[] }>().data[0];
}

const sayWrong = async (hintId: string) =>
  (await as('contractor')).request(
    'POST',
    `${base}/ai-hints/${hintId}/feedback`,
    { ...headers, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    { verdict: 'wrong' },
  );

const notices = async (): Promise<number> => {
  const { rows } = await run(
    `select count(*)::int as n from notification
     where tenant_id = $1 and type_key = 'hints.check_suppressed'`,
    [TENANT],
  );
  return (rows[0] as { n: number }).n;
};

const setAdministrator = (on: boolean) =>
  run(
    `update organisation_member_roles r set role_key = $1 from memberships m
     where m.id = r.membership_id and m.user_id = $2 and r.role_key = $3`,
    on
      ? ['tenant_admin', who('administrator').userId, 'organisation_admin']
      : ['organisation_admin', who('administrator').userId, 'tenant_admin'],
  );

/** Verdicts of others in the installation, as their feedback would have tallied them. */
const others = (count: number, verdict: string, age = '1 day') =>
  run(
    `insert into ai_hint_check_verdicts (tenant_id, hint_id, user_id, check_id, verdict, created_at)
     select $1, gen_random_uuid(), gen_random_uuid(), 'R1-01', $2, now() - $3::interval
     from generate_series(1, $4)`,
    [TENANT, verdict, age, count],
  );

describe('switching a check off', () => {
  it('lets the host administrator stop one check and start it again', async () => {
    expect(await check('R1-01')).toMatchObject({ state: 'on', reason: null });
    const off = await put('administrator', 'R1-01', 'suppressed');
    expect(off.statusCode, off.body).toBe(200);
    expect(await check('R1-01')).toMatchObject({ state: 'suppressed', reason: 'manual' });
    expect(await hintOnADraft()).toBeUndefined();
    const asked = await run(
      `select check_ids from ai_hint_runs where tenant_id = $1 order by created_at desc limit 1`,
      [TENANT],
    );
    expect((asked.rows[0] as { check_ids: string[] }).check_ids).not.toContain('R1-01');

    expect((await put('administrator', 'R1-01', 'on')).statusCode).toBe(200);
    expect(await hintOnADraft()).toMatchObject({ checkId: 'R1-01' });
    expect((await put('administrator', 'R9-99', 'on')).statusCode).toBe(404);
  });

  it.each(['contractor', 'consultant'])(
    'refuses %s, who is not its administrator',
    async (name) => {
      expect((await get(name, CHECKS)).statusCode).toBe(404);
      expect((await put(name, 'R1-01', 'suppressed')).statusCode).toBe(404);
      expect(await check('R1-01')).toMatchObject({ state: 'on' });
    },
  );

  it('switches a check off when twenty verdicts are mostly against it', async () => {
    const hint = await hintOnADraft();
    await others(11, 'wrong');
    await others(8, 'useful');
    expect((await sayWrong(hint?.id ?? '')).statusCode).toBe(200);
    expect(await check('R1-01')).toMatchObject({ state: 'suppressed', reason: 'auto_feedback' });
    const audited = await run(
      `select count(*)::int as n from audit_event
       where tenant_id = $1 and action = 'ai_review_hints.check_suppressed'`,
      [TENANT],
    );
    expect(audited.rows[0]).toEqual({ n: 1 });
    await deliverCheckNotices();
    const told = await run(
      `select u.id from notification n join users u on u.id = n.recipient_user_id
       where n.tenant_id = $1 and n.type_key = 'hints.check_suppressed'`,
      [TENANT],
    );
    expect(told.rows).toEqual([{ id: who('administrator').userId }]);
    const feed = await get('administrator', '/api/v1/me/notifications?language=en');
    expect(feed.body).toContain('A check of the AI hints switched itself off');
    expect((await get('contractor', '/api/v1/me/notifications?language=en')).body).not.toContain(
      'A check of the AI hints',
    );
    // Somebody who is no longer an administrator reads it no more.
    await setAdministrator(false);
    const after = await get('administrator', '/api/v1/me/notifications?language=en');
    await setAdministrator(true);
    expect(after.body).not.toContain('A check of the AI hints');
  });

  it('keeps it on below twenty, and for verdicts older than the window', async () => {
    const hint = await hintOnADraft();
    await others(18, 'wrong');
    await others(40, 'wrong', '31 days');
    await sayWrong(hint?.id ?? '');
    expect(await check('R1-01')).toMatchObject({ state: 'on' });
  });

  it('does not count again what was said before a person switched it back on', async () => {
    const hint = await hintOnADraft();
    await others(40, 'wrong');
    await put('administrator', 'R1-01', 'suppressed');
    await put('administrator', 'R1-01', 'on');
    expect((await sayWrong(hint?.id ?? '')).statusCode).toBe(200);
    expect(await check('R1-01')).toMatchObject({ state: 'on', reason: 'manual' });
  });

  it('switches itself off a second time, on what is said after a person switched it on', async () => {
    const noticesBefore = await notices();
    for (const round of [1, 2]) {
      await put('administrator', 'R1-01', 'on');
      const hint = await hintOnADraft();
      await others(19, 'wrong', '0 seconds');
      const said = await sayWrong(hint?.id ?? '');
      expect(said.statusCode, `round ${String(round)}: ${said.body}`).toBe(200);
      expect(await check('R1-01')).toMatchObject({ state: 'suppressed', reason: 'auto_feedback' });
    }
    await deliverCheckNotices();
    expect((await notices()) - noticesBefore).toBeGreaterThanOrEqual(2);
  });

  it('is not switched off by one person, however often they say it', async () => {
    const hint = await hintOnADraft();
    await run(
      `insert into ai_hint_check_verdicts (tenant_id, hint_id, user_id, check_id, verdict, created_at)
       select $1, gen_random_uuid(), $2, 'R1-01', 'wrong', now() from generate_series(1, 30)`,
      [TENANT, who('contractor').userId],
    );
    await others(5, 'useful');
    expect((await sayWrong(hint?.id ?? '')).statusCode).toBe(200);
    expect(await check('R1-01')).toMatchObject({ state: 'on' });
  });

  it('records who switched a check off and on, with what it was and became', async () => {
    const recorded = async () =>
      (
        await run(
          `select actor_id, before_hash, after_hash from audit_event
           where tenant_id = $1 and action = 'ai_review_hints.setting_changed'
           order by occurred_at`,
          [TENANT],
        )
      ).rows as { actor_id: string; before_hash: string; after_hash: string }[];
    const earlier = (await recorded()).length;

    await put('administrator', 'R1-01', 'suppressed');
    await put('administrator', 'R1-01', 'on');
    await put('administrator', 'R1-01', 'on');

    const rows = (await recorded()).slice(earlier);
    const administrator = who('administrator').userId;
    expect(rows.map((row) => row.actor_id)).toEqual([administrator, administrator]);
    const [off, on] = rows;
    expect(off?.after_hash).not.toBe(off?.before_hash);
    expect([on?.before_hash, on?.after_hash]).toEqual([off?.after_hash, off?.before_hash]);
  });
});

describe('the kill switch of a check', () => {
  const hintsOfItsDraft = async (hintId: string) => {
    const { rows } = await run('select submittal_revision_id as id from ai_hints where id = $1', [
      hintId,
    ]);
    const { id } = rows[0] as { id: string };
    return `${base}/ai-hints?submittalRevisionId=${id}`;
  };

  it('hides what the check said and stops it, at once, deleting nothing', async () => {
    const url = await hintsOfItsDraft((await hintOnADraft())?.id ?? '');
    const shown = async () => (await get('contractor', url)).json<{ data: unknown[] }>().data;

    await put('administrator', 'R1-01', 'suppressed');
    expect(await shown()).toHaveLength(1);

    await put('administrator', 'R1-01', 'killed');
    expect(await shown()).toEqual([]);
    expect(await hintOnADraft()).toBeUndefined();

    await put('administrator', 'R1-01', 'on');
    expect(await shown()).toHaveLength(1);
  });

  it('is not undone into a mere switch-off by a verdict that was under way', async () => {
    await put('administrator', 'R1-01', 'killed');
    await others(40, 'wrong', '0 seconds');

    // The route no longer shows the hint, so a late verdict is only a race: count it directly.
    await database.withTenant(TENANT, (tx) =>
      tallyVerdict(
        tx,
        { audit: new AuditWriter(), outbox: new Outbox() },
        {
          tenantId: TENANT,
          userId: who('contractor').userId,
          hintId: randomUUID(),
          checkId: 'R1-01',
          verdict: 'wrong',
        },
      ),
    );

    expect(await check('R1-01')).toMatchObject({ state: 'killed', reason: 'manual' });
  });

  it('is not overwritten by an automatic switch-off that read the state before it', async () => {
    await put('administrator', 'R1-01', 'killed');

    const switched = await database.withTenant(TENANT, (tx) =>
      switchOffOnFeedback(tx, TENANT, 'R1-01'),
    );

    expect(switched).toBe(false);
    expect(await check('R1-01')).toMatchObject({ state: 'killed', reason: 'manual' });
  });

  it('stops a queued run without asking the model', async () => {
    const asked = await ask('contractor', await draft(who('consultant').organisationId));
    const runId = asked.json<{ data: { id: string }[] }>().data[0]?.id ?? '';
    await run(
      `insert into ai_hint_check_states (tenant_id, check_id, state, reason, changed_at)
       select $1, unnest(check_ids), 'killed', 'manual', now() from ai_hint_runs where id = $2`,
      [TENANT, runId],
    );

    await deliver(runId);

    const done = await get('contractor', `${base}/ai-hint-runs/${runId}`);
    expect(done.json()).toMatchObject({ status: 'unavailable', unavailableReason: 'disabled' });
  });
});
