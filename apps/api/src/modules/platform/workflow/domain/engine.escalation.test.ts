import { describe, expect, it } from 'vitest';
import { definition, serial, step } from './fixtures.js';
import { decide, makeDeps, start, statusOf } from './testing.js';
import { startWorkflow } from './start.js';
import { startInput } from './testing.js';

/** L-045: an owner approval step chosen by a rule on the record, after the consultant's. */
const variation = definition(
  serial(
    step('consultantAssessment', { permission: 'variation:assess' }),
    step('ownerApproval', {
      permission: 'variation:approve',
      assigneeRule: { kind: 'role', role: 'owner_representative' },
      when: {
        or: [
          { gt: ['commercial.amountMinor', 'threshold.consultantAuthorityMinor'] },
          { in: ['facts.category', ['scopeChange', 'specDeviation']] },
        ],
      },
    }),
  ),
  { commercialFacts: ['amountMinor'] },
);

const commercial = (amountMinor: number) => ({
  facts: { amountMinor },
  thresholds: { consultantAuthorityMinor: 2_000_000 },
});

describe('conditional owner escalation (L-045)', () => {
  it('adds the owner approval after the consultant when the amount is above their authority', async () => {
    let { state } = await start(variation, {
      input: { factsPublic: { category: 'minor' }, commercial: commercial(5_000_000) },
    });
    expect(state.plan['ownerApproval']).toBe('applicable');
    ({ state } = await decide(state, variation, 'consultantAssessment'));
    expect(statusOf(state)).toEqual({ consultantAssessment: 'decided', ownerApproval: 'open' });
  });

  it('skips the owner step when the amount is within authority and the category does not require it', async () => {
    const { state } = await start(variation, {
      input: { factsPublic: { category: 'minor' }, commercial: commercial(1_000_000) },
    });
    expect(state.plan['ownerApproval']).toBe('skipped');
    const done = await decide(state, variation, 'consultantAssessment');
    expect(done.state.status).toBe('closed');
  });

  it('adds the owner step for a category that requires it, whatever the amount', async () => {
    const { state } = await start(variation, {
      input: { factsPublic: { category: 'specDeviation' }, commercial: commercial(10) },
    });
    expect(state.plan['ownerApproval']).toBe('applicable');
  });

  it('the plan holds no amount: only applicable or skipped is stored', async () => {
    const { state } = await start(variation, {
      input: { factsPublic: { category: 'minor' }, commercial: commercial(5_000_000) },
    });
    expect(JSON.stringify(state)).not.toContain('5000000');
    expect(JSON.stringify(state)).not.toContain('2000000');
  });

  it('refuses to plan without the commercial block (FACT_MISSING), so a step is never skipped by accident', async () => {
    await expect(
      startWorkflow(startInput({ factsPublic: { category: 'minor' } }), variation, makeDeps()),
    ).rejects.toMatchObject({ code: 'FACT_MISSING' });
  });
});
