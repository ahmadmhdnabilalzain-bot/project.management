/** The monthly budget against a real database, as the runtime role. */
import { randomUUID } from 'node:crypto';
import { ASSISTANT_LIMITS, ASSISTANT_STATEMENT_VERSION } from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AssistantBudgetExhaustedError,
  AssistantNotEnabledError,
} from '../../../src/modules/assistant/assistant.errors.js';
import { AiBudgetRepository } from '../../../src/modules/assistant/budget/budget.repository.js';
import {
  AiBudgetService,
  type BudgetTurn,
} from '../../../src/modules/assistant/budget/budget.service.js';
import { AuditWriter } from '../../../src/platform/audit/audit-writer.js';
import type { Database } from '../../../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from '../../support/migrated-postgres.js';

const TENANT = randomUUID();
const USER = randomUUID();
const PRICE = ASSISTANT_LIMITS.reservationMicroUsd;

let fixture: MigratedPostgres;
let database: Database;
let now = new Date('2027-01-05T08:00:00Z');
let budget: AiBudgetService;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
const turn = (): BudgetTurn => ({ tenantId: TENANT, turnId: randomUUID(), userId: USER });

async function enable(limit: number, enabled = true, version = ASSISTANT_STATEMENT_VERSION) {
  await run(
    `insert into ai_feature_settings (tenant_id, feature, enabled, monthly_budget_micro_usd,
       accepted_by, accepted_at, statement_version)
     values ($1, 'assistant', $2, $3, $4, now(), $5)
     on conflict (tenant_id, feature) do update set enabled = $2, monthly_budget_micro_usd = $3,
       statement_version = $5`,
    [TENANT, enabled, limit, USER, version],
  );
}

async function period() {
  const { rows } = await run(
    `select limit_micro_usd::int as limit, reserved_micro_usd::int as reserved,
       spent_micro_usd::int as spent, overshoot_micro_usd::int as overshoot
     from ai_budget_periods where tenant_id = $1`,
    [TENANT],
  );
  return rows[0] as Record<'limit' | 'reserved' | 'spent' | 'overshoot', number>;
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(8);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into users (id, tenant_id, display_name) values ($1, $2, 'A')`, [USER, TENANT]);
  budget = new AiBudgetService({
    database,
    repository: new AiBudgetRepository(),
    audit: new AuditWriter(),
    now: () => now,
  });
});

beforeEach(async () => {
  now = new Date('2027-01-05T08:00:00Z');
  await run('delete from ai_budget_reservations');
  await run('delete from ai_budget_periods');
  await run('delete from ai_feature_settings');
});

afterAll(async () => {
  await fixture.stop();
});

describe('assistant.budget', () => {
  it('refuses when nobody enabled the assistant, and creates no period', async () => {
    await expect(budget.reserve(turn())).rejects.toThrow(AssistantNotEnabledError);
    expect(await period()).toBeUndefined();
  });

  it.each([
    ['switched off', false, ASSISTANT_STATEMENT_VERSION],
    ['back at an older statement', true, '2026-01'],
  ])('refuses once it is %s, although this month has a budget', async (_name, enabled, version) => {
    await enable(PRICE * 10);
    await budget.reserve(turn());
    await enable(PRICE * 10, enabled, version);

    await expect(budget.reserve(turn())).rejects.toThrow(AssistantNotEnabledError);
    expect((await period()).reserved).toBe(PRICE);
  });

  it('never overshoots when many reserve at once', async () => {
    await enable(PRICE * 3);

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => budget.reserve(turn())),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3);
    for (const result of results.filter((one) => one.status === 'rejected')) {
      expect(result.reason).toBeInstanceOf(AssistantBudgetExhaustedError);
    }
    expect(await period()).toMatchObject({ reserved: PRICE * 3, spent: 0 });
  });

  it('books what a turn cost, once', async () => {
    await enable(PRICE * 3);
    const one = turn();
    await budget.reserve(one);

    await budget.settle(one, 1_000);
    await budget.settle(one, 1_000);
    expect(await budget.release(one)).toBe(false);

    expect(await period()).toMatchObject({ reserved: 0, spent: 1_000, overshoot: 0 });
  });

  it('counts a cost above the reservation as overshoot, which later turns respect', async () => {
    await enable(PRICE * 2);
    const one = turn();
    await budget.reserve(one);

    await budget.settle(one, PRICE + 500);

    expect(await period()).toMatchObject({ reserved: 0, spent: PRICE, overshoot: 500 });
    await expect(budget.reserve(turn())).rejects.toThrow(AssistantBudgetExhaustedError);
  });

  it('gives back what a free turn held', async () => {
    await enable(PRICE);
    const one = turn();
    await budget.reserve(one);

    expect(await budget.release(one)).toBe(true);

    expect(await period()).toMatchObject({ reserved: 0, spent: 0 });
  });

  it('sweeps only the reservations that expired, and counts a late settle', async () => {
    await enable(PRICE * 3);
    const dead = turn();
    await budget.reserve(dead);
    now = new Date(now.getTime() + ASSISTANT_LIMITS.reservationTtlSeconds * 1_000 + 1);
    await budget.reserve(turn());

    expect(await budget.sweep(TENANT)).toBe(1);
    expect(await period()).toMatchObject({ reserved: PRICE, spent: 0 });

    await budget.settle(dead, 700);
    await budget.settle(dead, 700);
    expect(await period()).toMatchObject({ reserved: PRICE, spent: 0, overshoot: 700 });
  });

  it('writes who reserved and what was booked to the audit log', async () => {
    await enable(PRICE);
    const one = turn();
    await budget.reserve(one);
    await budget.settle(one, 10);

    const { rows } = await run(
      'select action, actor_id from audit_event where record_id = $1 order by action',
      [one.turnId],
    );
    expect(rows).toEqual([
      { action: 'ai.budget.reserved', actor_id: USER },
      { action: 'ai.budget.settled', actor_id: USER },
    ]);
  });
});
