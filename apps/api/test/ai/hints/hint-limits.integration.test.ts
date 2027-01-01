/**
 * What holds a run back: the hourly allowance of a person, the money set aside for a run and the
 * one set of hints a run may write.
 */
import { randomUUID } from 'node:crypto';
import { takeRunAllowance } from '../../../src/modules/hints/runs/hint-rate.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ask,
  base,
  database,
  deliver,
  draft,
  get,
  run,
  startHintWorld,
  stopHintWorld,
  switchOn,
  TENANT,
  who,
} from './hint-run.fixture.js';

beforeAll(startHintWorld);
afterAll(stopHintWorld);

beforeAll(switchOn);

describe('the limits of a run', () => {
  it('stops a person at twenty runs an hour, on whichever project, also two at once', async () => {
    const person = { tenantId: TENANT, userId: randomUUID() };
    await takeRunAllowance(database, person, 19);

    const both = await Promise.allSettled([
      takeRunAllowance(database, person, 1),
      takeRunAllowance(database, person, 1),
    ]);

    expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('answers a person past the allowance with 429 and sets no money aside', async () => {
    const draftId = await draft(who('consultant').organisationId);
    await run(
      `insert into ai_hint_rate_windows (tenant_id, user_id, window_start, runs)
       values ($1, $2, date_trunc('hour', now()), 20)
       on conflict (tenant_id, user_id, window_start) do update set runs = 20`,
      [TENANT, who('contractor').userId],
    );

    const response = await ask('contractor', draftId);

    expect(response.statusCode, response.body).toBe(429);
    const { rows } = await run('select count(*)::int as n from ai_budget_reservations');
    expect(rows).toEqual([{ n: 0 }]);
    await run('delete from ai_hint_rate_windows');
  });

  it('calls no model for a run whose money was given back while it waited', async () => {
    const draftId = await draft(who('consultant').organisationId);
    const asked = await ask('contractor', draftId);
    const id = asked.json<{ data: { id: string }[] }>().data[0]?.id ?? '';
    // It stays set aside while the run waits for a worker, far longer than a chat turn would.
    const { rows } = await run(
      `select expires_at > now() + interval '50 minutes' as lasts
         from ai_budget_reservations where turn_id = $1`,
      [id],
    );
    expect(rows).toEqual([{ lasts: true }]);
    await run(
      `with gone as (update ai_budget_reservations set state = 'released', settled_micro_usd = 0
         where turn_id = $1 returning period_id, amount_micro_usd)
       update ai_budget_periods p set reserved_micro_usd = p.reserved_micro_usd - gone.amount_micro_usd
         from gone where p.id = gone.period_id`,
      [id],
    );

    await deliver(id);

    const done = await get('contractor', `${base}/ai-hint-runs/${id}`);
    expect(done.json(), done.body).toMatchObject({
      status: 'unavailable',
      unavailableReason: 'budget',
      hintCount: 0,
    });
  });

  it('writes one set of hints when two deliveries overlap', async () => {
    const draftId = await draft(who('consultant').organisationId);
    const asked = await ask('contractor', draftId);
    const id = asked.json<{ data: { id: string }[] }>().data[0]?.id ?? '';

    await Promise.allSettled([deliver(id), deliver(id)]);

    const { rows } = await run('select count(*)::int as n from ai_hints where run_id = $1', [id]);
    expect(rows).toEqual([{ n: 1 }]);
  });
});
