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
  deliver,
  draft,
  get,
  headers,
  restart,
  run,
  startHintWorld,
  stopHintWorld,
  switchOn,
  TENANT,
  who,
} from './hint-run.fixture.js';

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
  readonly stopped: boolean;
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
    expect(await check('R1-01')).toMatchObject({ state: 'on', reason: null, stopped: false });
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
    await sayWrong(hint?.id ?? '');
    expect(await check('R1-01')).toMatchObject({ state: 'on', reason: 'manual' });
  });
});

describe('the kill switches of the people who run the installation', () => {
  it('stops new runs and hides shown hints of a switched-off check, deleting nothing', async () => {
    const hint = await hintOnADraft();
    const revision = await run('select submittal_revision_id as id from ai_hints where id = $1', [
      hint?.id,
    ]);
    const { id } = revision.rows[0] as { id: string };
    const url = `${base}/ai-hints?submittalRevisionId=${id}`;
    await restart({ AI_HINTS_DISABLED_CHECKS: 'R1-01' });
    expect((await get('contractor', url)).json()).toEqual({ data: [] });
    expect(await check('R1-01')).toMatchObject({ state: 'on', stopped: true });

    await restart({ AI_HINTS_KILLED: 'true' });
    expect((await get('contractor', url)).statusCode).toBe(404);

    await restart({});
    expect((await get('contractor', url)).json<{ data: unknown[] }>().data).toHaveLength(1);
  });
});
