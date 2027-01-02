import { describe, expect, it } from 'vitest';
import { definition, serial, step } from './fixtures.js';
import { decideStep } from './decide.js';
import { decide, makeDeps, start, startInput, statusOf, stepOf } from './testing.js';
import { startWorkflow } from './start.js';
import { WorkflowRuleError } from './errors.js';

describe('startWorkflow', () => {
  it('opens the first step of a serial chain and leaves the rest pending', async () => {
    const chain = definition(serial(step('contractor'), step('consultant')));
    const { state, effects } = await start(chain);
    expect(state.status).toBe('open');
    expect(state.cycle).toBe(1);
    expect(statusOf(state)).toEqual({ contractor: 'open', consultant: 'pending' });
    expect(stepOf(state, 'contractor').candidates.map((c) => c.userId)).toEqual(['reviewer']);
    expect(effects).toEqual([{ type: 'step_opened', stepId: stepOf(state, 'contractor').id }]);
    expect(state.rowVersion).toBe(1);
  });

  it('skips a step whose static condition is false and records it', async () => {
    const chain = definition(
      serial(
        step('contractor', { when: { eq: ['facts.hasSubcontractor', true] } }),
        step('consultant'),
      ),
    );
    const { state, effects } = await start(chain, {
      input: { factsPublic: { hasSubcontractor: false } },
    });
    expect(statusOf(state)).toEqual({ contractor: 'skipped', consultant: 'open' });
    expect(effects.map((e) => e.type)).toEqual(['step_skipped', 'step_opened']);
  });

  it('refuses a record to which no step applies (NO_APPLICABLE_STEP)', async () => {
    const chain = definition(serial(step('a', { when: { eq: ['facts.x', true] } })));
    await expect(start(chain, { input: { factsPublic: { x: false } } })).rejects.toMatchObject({
      code: 'NO_APPLICABLE_STEP',
      status: 422,
    });
  });

  it('refuses a condition over a fact the module did not supply (FACT_MISSING)', async () => {
    const chain = definition(serial(step('a', { when: { eq: ['facts.x', true] } })));
    await expect(start(chain)).rejects.toMatchObject({ code: 'FACT_MISSING', status: 422 });
  });

  it('marks a step unassignable when nobody eligible remains, and never auto-approves it', async () => {
    const chain = definition(
      serial(step('approve', { constraints: { actorNot: ['instance.submitter'] } })),
    );
    const { state, effects } = await start(chain, {
      candidates: { approve: ['author'] },
      input: { submitterId: 'author' },
    });
    expect(stepOf(state, 'approve').status).toBe('unassignable');
    expect(effects.map((e) => e.type)).toEqual(['step_unassignable']);
    expect(state.status).toBe('open');
  });

  it('rejects facts that are too large or badly shaped as a module bug', async () => {
    const chain = definition(serial(step('a')));
    const deps = makeDeps();
    await expect(
      startWorkflow(startInput({ factsPublic: { Bad_Key: 1 } }), chain, deps),
    ).rejects.toThrow(/camelCase/);
    await expect(
      startWorkflow(startInput({ factsPublic: { note: 'has spaces and !' } }), chain, deps),
    ).rejects.toThrow(/short code/);
    await expect(
      startWorkflow(startInput({ factsPublic: { amount: 1.5 } }), chain, deps),
    ).rejects.toThrow(/integer/);
  });

  it('rejects extra constraints that name an unknown step', async () => {
    const chain = definition(serial(step('a')));
    await expect(
      startWorkflow(
        startInput({ extraConstraints: [{ stepKey: 'nope', actorNot: ['instance.submitter'] }] }),
        chain,
        makeDeps(),
      ),
    ).rejects.toThrow(/unknown step/);
  });

  it('refuses a template that lacks a constrained step as TEMPLATE_INVALID, not as a crash', async () => {
    // The definition is data a tenant or a project published: sending a record must answer 422.
    await expect(
      startWorkflow(
        startInput({ extraConstraints: [{ stepKey: 'gone', actorNot: ['instance.submitter'] }] }),
        definition(serial(step('a'))),
        makeDeps(),
      ),
    ).rejects.toMatchObject({ rule: 'TEMPLATE_INVALID' });
  });
});

describe('decideStep in a serial chain', () => {
  const chain = definition(serial(step('contractor'), step('consultant'), step('client')));

  it('moves to the next step and closes as approved after the last', async () => {
    let { state } = await start(chain);
    ({ state } = await decide(state, chain, 'contractor'));
    expect(statusOf(state)).toEqual({
      contractor: 'decided',
      consultant: 'open',
      client: 'pending',
    });
    ({ state } = await decide(state, chain, 'consultant'));
    const final = await decide(state, chain, 'client');
    expect(final.state.status).toBe('closed');
    expect(final.state.closeOutcome).toBe('approved');
    expect(final.state.decisiveOutcome).toBe('approved');
    expect(final.state.closedBy).toBe('user');
    expect(final.effects.map((e) => e.type)).toEqual(['step_decided', 'closed']);
    expect(final.state.decisions.map((d) => d.stepKey)).toEqual([
      'contractor',
      'consultant',
      'client',
    ]);
  });

  it('closes as approved_with_comments when the last decisive outcome is B', async () => {
    const one = definition(serial(step('only')));
    const { state } = await start(one);
    const done = await decide(state, one, 'only', { outcome: 'approved_with_comments' });
    expect(done.state.closeOutcome).toBe('approved_with_comments');
    expect(done.state.decisiveOutcome).toBe('approved_with_comments');
  });

  it('a final for_information step closes as noted and keeps the decisive outcome', async () => {
    const acknowledged = definition(
      serial(step('review'), step('acknowledge', { outcomes: ['for_information'] })),
    );
    let { state } = await start(acknowledged);
    ({ state } = await decide(state, acknowledged, 'review', {
      outcome: 'approved_with_comments',
    }));
    const done = await decide(state, acknowledged, 'acknowledge', { outcome: 'for_information' });
    expect(done.state.closeOutcome).toBe('noted');
    expect(done.state.decisiveOutcome).toBe('approved_with_comments');
  });

  it('an information-only chain closes as noted with no decisive outcome', async () => {
    const info = definition(serial(step('read', { outcomes: ['for_information'] })));
    const { state } = await start(info);
    const done = await decide(state, info, 'read', { outcome: 'for_information' });
    expect(done.state.closeOutcome).toBe('noted');
    expect(done.state.decisiveOutcome).toBeNull();
  });

  it('bumps the instance and the decided step row_version once per transition', async () => {
    const { state } = await start(chain);
    const before = state.rowVersion;
    const stepBefore = stepOf(state, 'contractor').rowVersion;
    const next = await decide(state, chain, 'contractor');
    expect(next.state.rowVersion).toBe(before + 1);
    expect(stepOf(next.state, 'contractor').rowVersion).toBe(stepBefore + 1);
    expect(stepOf(next.state, 'consultant').rowVersion).toBe(2);
  });

  it('does not mutate the state it was given', async () => {
    const { state } = await start(chain);
    const snapshot = structuredClone(state);
    await decide(state, chain, 'contractor');
    expect(state).toEqual(snapshot);
  });

  it('reports a missing step as not found (404)', async () => {
    const { state } = await start(chain);
    await expect(
      decideStep(
        state,
        chain,
        {
          stepId: 'no-such-step',
          actorId: 'reviewer',
          actorOrganisationId: 'org-a',
          outcome: 'approved',
        },
        makeDeps(),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});

describe('dynamic conditions on earlier outcomes (ER-1)', () => {
  const chain = definition(
    serial(
      step('review'),
      step('acknowledge', {
        outcomes: ['for_information'],
        when: { eq: ['steps.review.outcome', 'approved_with_comments'] },
      }),
      step('client'),
    ),
  );

  it('opens the acknowledgement only after a B decision', async () => {
    let { state } = await start(chain);
    ({ state } = await decide(state, chain, 'review', { outcome: 'approved_with_comments' }));
    expect(statusOf(state)['acknowledge']).toBe('open');
  });

  it('skips the acknowledgement after an A decision and goes straight to the next step', async () => {
    let { state } = await start(chain);
    const next = await decide(state, chain, 'review', { outcome: 'approved' });
    state = next.state;
    expect(statusOf(state)).toEqual({ review: 'decided', acknowledge: 'skipped', client: 'open' });
    expect(next.effects.map((e) => e.type)).toContain('step_skipped');
  });
});

describe('error type', () => {
  it('throws WorkflowRuleError with a status for a business rule', async () => {
    const chain = definition(serial(step('a', { when: { eq: ['facts.x', true] } })));
    const error = await start(chain, { input: { factsPublic: { x: false } } }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(WorkflowRuleError);
  });
});
