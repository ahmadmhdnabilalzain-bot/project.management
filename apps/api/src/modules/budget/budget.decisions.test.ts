/**
 * The stage check. No budget permission is held back by a stage today, so a write that is held
 * back stands in here: the test fails if the check is no longer made.
 */
import { describe, expect, it, vi } from 'vitest';
import { StageGateClosedError } from '../../platform/authz/stage-gate-closed.error.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type BudgetCaller, BudgetDecisions } from './budget.decisions.js';

const atAppointment = {
  select: () => ({
    from: () => ({ where: () => Promise.resolve([{ stage: 'appointment', earlyWorks: false }]) }),
  }),
} as unknown as TenantTransaction;

const caller = {
  projectId: 'p',
  participantId: 'a',
  principal: { userId: 'u', tenantId: 't', orgId: 'o' },
} as BudgetCaller;

describe('the budget’s authorisation', () => {
  it('lets the stage of the project hold a permitted write back', async () => {
    const logger = { info: vi.fn(), debug: vi.fn(), error: vi.fn() };
    const decisions = new BudgetDecisions({}, logger);
    vi.spyOn(decisions, 'may').mockReturnValue(true);

    await expect(
      decisions.require(atAppointment, caller, 'subcontract:create'),
    ).rejects.toBeInstanceOf(StageGateClosedError);
  });
});
