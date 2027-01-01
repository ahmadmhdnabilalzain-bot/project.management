import { describe, expect, it } from 'vitest';
import { decideStep } from './decide.js';
import { definition, serial, step } from './fixtures.js';
import { decide, makeDeps, start, stepOf } from './testing.js';

describe('decision checks and their order', () => {
  const chain = definition(
    serial(step('only', { outcomes: ['approved', 'rejected'], signatureRequired: true })),
  );

  it('403 for a user who is not an assignee, before any other check', async () => {
    const { state } = await start(chain);
    const error = await decide(state, chain, 'only', {
      actorId: 'stranger',
      outcome: 'rejected',
      expectedStepRowVersion: 99,
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'FORBIDDEN', status: 403, rule: 'NOT_ASSIGNEE' });
  });

  it('409 STALE_VERSION before STEP_NOT_OPEN: a client that lost a race sees the stale version', async () => {
    const one = definition(serial(step('only')));
    const { state } = await start(one);
    const seen = stepOf(state, 'only').rowVersion;
    const decided = await decide(state, one, 'only');
    await expect(
      decide(decided.state, one, 'only', { expectedStepRowVersion: seen }),
    ).rejects.toMatchObject({
      code: 'STALE_VERSION',
      status: 409,
      params: { currentRowVersion: seen + 1 },
    });
  });

  it('409 STEP_NOT_OPEN when the version is current but the step is not open', async () => {
    const one = definition(serial(step('only')));
    const { state } = await start(one);
    const decided = await decide(state, one, 'only');
    const current = stepOf(decided.state, 'only').rowVersion;
    await expect(
      decide(decided.state, one, 'only', { expectedStepRowVersion: current }),
    ).rejects.toMatchObject({ code: 'STEP_NOT_OPEN', status: 409 });
  });

  it('409 STEP_NOT_OPEN for a pending step', async () => {
    const two = definition(serial(step('a'), step('b')));
    const { state } = await start(two);
    await expect(decide(state, two, 'b')).rejects.toMatchObject({ code: 'STEP_NOT_OPEN' });
  });

  it('422 OUTCOME_NOT_ALLOWED for an outcome the step does not list', async () => {
    const { state } = await start(chain);
    await expect(
      decide(state, chain, 'only', { outcome: 'for_information' }),
    ).rejects.toMatchObject({
      code: 'OUTCOME_NOT_ALLOWED',
      status: 422,
    });
  });

  it('422 SIGNATURE_REQUIRED without a signature event, accepted with one', async () => {
    const { state } = await start(chain);
    await expect(decide(state, chain, 'only')).rejects.toMatchObject({
      code: 'SIGNATURE_REQUIRED',
      status: 422,
    });
    const done = await decide(state, chain, 'only', { signatureEventId: 'sig-1' });
    expect(done.state.decisions[0]?.signatureEventId).toBe('sig-1');
  });

  it('asks the verifier about this actor, step and cycle, and a refusal stops the decision', async () => {
    const { state } = await start(chain);
    const asked: unknown[] = [];
    const deps = {
      ...makeDeps(),
      verifySignature: (check: unknown) => {
        asked.push(check);
        return Promise.reject(new Error('signature refused'));
      },
    };
    const target = stepOf(state, 'only');
    await expect(
      decideStep(
        state,
        chain,
        {
          stepId: target.id,
          actorId: 'reviewer',
          actorOrganisationId: 'org-a',
          outcome: 'approved',
          signatureEventId: 'sig-9',
        },
        deps,
      ),
    ).rejects.toThrow('signature refused');
    expect(asked).toEqual([
      {
        signatureEventId: 'sig-9',
        actorId: 'reviewer',
        instanceId: state.id,
        stepId: target.id,
        cycle: 1,
        actorOrganisationId: 'org-a',
        actingForId: null,
        outcome: 'approved',
      },
    ]);
  });

  it('fails closed: a signature id with no verifier configured is refused, not trusted', async () => {
    const { state } = await start(chain);
    const { verifySignature: _verifier, ...withoutVerifier } = makeDeps();
    await expect(
      decideStep(
        state,
        chain,
        {
          stepId: stepOf(state, 'only').id,
          actorId: 'reviewer',
          actorOrganisationId: 'org-a',
          outcome: 'approved',
          signatureEventId: 'sig-1',
        },
        withoutVerifier,
      ),
    ).rejects.toThrow(/no signature verifier/);
  });

  it('refuses a decision on an instance that is not open', async () => {
    const one = definition(serial(step('only')));
    const { state } = await start(one);
    const decided = await decide(state, one, 'only');
    await expect(
      decideStep(
        { ...decided.state, steps: state.steps },
        one,
        {
          stepId: stepOf(state, 'only').id,
          actorId: 'reviewer',
          actorOrganisationId: 'org-a',
          outcome: 'approved',
        },
        makeDeps(),
      ),
    ).rejects.toMatchObject({ code: 'STEP_NOT_OPEN' });
  });
});

describe('segregation of duties (maker-checker)', () => {
  it('the submitter cannot approve their own submission (SEGREGATION_OF_DUTIES, 422)', async () => {
    const chain = definition(
      serial(step('approve', { constraints: { actorNot: ['instance.submitter'] } })),
    );
    const { state } = await start(chain, {
      candidates: { approve: ['author', 'finance'] },
      input: { submitterId: 'author' },
    });
    await expect(decide(state, chain, 'approve', { actorId: 'author' })).rejects.toMatchObject({
      code: 'SEGREGATION_OF_DUTIES',
      status: 422,
      params: { ruleKey: 'instance.submitter' },
    });
    const done = await decide(state, chain, 'approve', { actorId: 'finance' });
    expect(done.state.closeOutcome).toBe('approved');
  });

  it('payroll: approver is not the preparer, the SIF submitter is not the approver, the preparer may submit', async () => {
    const payroll = definition(
      serial(
        step('approve', { constraints: { actorNot: ['instance.submitter'] } }),
        step('submitSif', { constraints: { actorNot: ['step:approve.actor'] } }),
      ),
    );
    const candidates = { approve: ['hr', 'fin1', 'fin2'], submitSif: ['hr', 'fin1', 'fin2'] };
    let { state } = await start(payroll, { candidates, input: { submitterId: 'hr' } });
    await expect(decide(state, payroll, 'approve', { actorId: 'hr' })).rejects.toMatchObject({
      code: 'SEGREGATION_OF_DUTIES',
    });
    ({ state } = await decide(state, payroll, 'approve', { actorId: 'fin1' }, { candidates }));
    await expect(decide(state, payroll, 'submitSif', { actorId: 'fin1' })).rejects.toMatchObject({
      code: 'SEGREGATION_OF_DUTIES',
      params: { ruleKey: 'step:approve.actor' },
    });
    const done = await decide(state, payroll, 'submitSif', { actorId: 'hr' });
    expect(done.state.status).toBe('closed');
  });

  it('a module can tighten the template with an extra constraint (three-person mode)', async () => {
    const payroll = definition(serial(step('approve'), step('submitSif')));
    const candidates = { approve: ['hr', 'fin1'], submitSif: ['hr', 'fin1', 'fin2'] };
    let { state } = await start(payroll, {
      candidates,
      input: {
        submitterId: 'hr',
        extraConstraints: [
          { stepKey: 'submitSif', actorNot: ['instance.submitter', 'step:approve.actor'] },
        ],
      },
    });
    ({ state } = await decide(state, payroll, 'approve', { actorId: 'fin1' }, { candidates }));
    await expect(decide(state, payroll, 'submitSif', { actorId: 'hr' })).rejects.toMatchObject({
      code: 'SEGREGATION_OF_DUTIES',
    });
    const done = await decide(state, payroll, 'submitSif', { actorId: 'fin2' });
    expect(done.state.status).toBe('closed');
  });

  it('a reference to a step nobody has decided yet names no one', async () => {
    const chain = definition(
      serial(step('a'), step('b', { constraints: { actorNot: ['step:a.actor'] } })),
    );
    const { state } = await start(chain);
    expect(stepOf(state, 'b').status).toBe('pending');
  });
});

describe('parallel groups', () => {
  const rank = ['rejected', 'revise_and_resubmit', 'approved_with_comments', 'approved'] as const;
  const group = (join: 'all' | 'any' | { nOfM: number }) =>
    definition([
      {
        group: {
          key: 'reviews',
          join,
          steps: [step('consultant'), step('hse'), step('client')],
          outcomeRank: [...rank],
        },
      },
      ...serial(step('final')),
    ]);

  const members = { consultant: ['c'], hse: ['h'], client: ['k'], final: ['f'] };

  it('join all waits for every member and the worst decision wins', async () => {
    const chain = group('all');
    let { state } = await start(chain, { candidates: members });
    ({ state } = await decide(state, chain, 'consultant', { actorId: 'c', outcome: 'approved' }));
    ({ state } = await decide(state, chain, 'hse', {
      actorId: 'h',
      outcome: 'approved_with_comments',
    }));
    expect(state.status).toBe('open');
    expect(stepOf(state, 'final').status).toBe('pending');
    const last = await decide(
      state,
      chain,
      'client',
      { actorId: 'k', outcome: 'approved' },
      { candidates: members },
    );
    expect(stepOf(last.state, 'final').status).toBe('open');
  });

  it('join all: one return among approvals returns the cycle once all have decided', async () => {
    const chain = group('all');
    let { state } = await start(chain, { candidates: members });
    ({ state } = await decide(state, chain, 'consultant', {
      actorId: 'c',
      outcome: 'revise_and_resubmit',
    }));
    ({ state } = await decide(state, chain, 'hse', { actorId: 'h', outcome: 'approved' }));
    expect(state.status).toBe('open');
    const last = await decide(state, chain, 'client', { actorId: 'k', outcome: 'approved' });
    expect(last.state.status).toBe('awaiting_resubmission');
    expect(last.effects.at(-1)).toEqual({ type: 'returned', outcome: 'revise_and_resubmit' });
  });

  it('join any closes the stage at the first decision and cancels the rest', async () => {
    const chain = group('any');
    const { state } = await start(chain, { candidates: members });
    const next = await decide(state, chain, 'hse', { actorId: 'h', outcome: 'approved' });
    expect(
      next.state.steps
        .filter((s) => s.stageIndex === 0)
        .map((s) => s.status)
        .sort(),
    ).toEqual(['cancelled', 'cancelled', 'decided']);
    expect(stepOf(next.state, 'final').status).toBe('open');
  });

  it('n_of_m completes at n decisions and cancels the rest', async () => {
    const chain = group({ nOfM: 2 });
    let { state } = await start(chain, { candidates: members });
    ({ state } = await decide(state, chain, 'consultant', { actorId: 'c' }));
    expect(stepOf(state, 'final').status).toBe('pending');
    const next = await decide(state, chain, 'hse', { actorId: 'h' });
    expect(stepOf(next.state, 'client').status).toBe('cancelled');
    expect(stepOf(next.state, 'final').status).toBe('open');
  });

  it('distinct actors: one user cannot decide two steps of the same stage', async () => {
    const chain = group('all');
    // `hse` needs a second person, or x's first decision would strand it and be refused.
    const shared = { consultant: ['x'], hse: ['x', 'y'], client: ['k'], final: ['f'] };
    let { state } = await start(chain, { candidates: shared });
    ({ state } = await decide(state, chain, 'consultant', { actorId: 'x' }));
    await expect(decide(state, chain, 'hse', { actorId: 'x' })).rejects.toMatchObject({
      code: 'SEGREGATION_OF_DUTIES',
      params: { ruleKey: 'distinct_actors' },
    });
  });
});

describe('an outcome that needs a reason', () => {
  const flow = definition(
    serial(step('review', { outcomes: ['approved', 'approved_with_comments', 'rejected'] })),
  );
  const options = { candidates: { review: ['checker'] } };

  it.each(['approved_with_comments', 'rejected'] as const)(
    'refuses %s without a comment',
    async (outcome) => {
      const opened = await start(flow, options);

      await expect(
        decide(
          opened.state,
          flow,
          'review',
          { actorId: 'checker', outcome, comment: undefined },
          options,
        ),
      ).rejects.toMatchObject({ rule: 'DECISION_COMMENT_REQUIRED' });
    },
  );

  it('keeps the comment on the decision', async () => {
    const opened = await start(flow, options);

    const decided = await decide(
      opened.state,
      flow,
      'review',
      { actorId: 'checker', outcome: 'rejected', comment: 'Wrong grid.' },
      options,
    );

    expect(decided.state.decisions).toMatchObject([{ comment: 'Wrong grid.', hasText: true }]);
  });
});
