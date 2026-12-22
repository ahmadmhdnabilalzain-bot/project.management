import { describe, expect, it } from 'vitest';
import { definition, group, serial, step } from './fixtures.js';
import { recallWorkflow } from './recall.js';
import { type ResubmitInput, resubmitWorkflow } from './start.js';
import type { WorkflowState } from './state.js';
import { decide, makeDeps, start, stepOf, type TestDepsOptions, by } from './testing.js';

const review = step('review', { constraints: { actorNot: ['instance.submitter'] } });
const two = definition(serial(step('prepare'), review));
const reviewers: TestDepsOptions = {
  candidates: { prepare: ['preparer'], review: ['author', 'colleague', 'delegator', 'reviewer'] },
};

const input = (overrides: Partial<ResubmitInput> = {}): ResubmitInput => ({
  templateVersion: 1,
  submitterId: 'colleague',
  submitterOrganisationId: 'org-a',
  factsPublic: {},
  ...overrides,
});

/** `author` submits, the preparer returns the record, `colleague` resubmits, the preparer approves. */
async function secondCycle(
  overrides: Partial<ResubmitInput> = {},
  options: Parameters<typeof start>[1] = reviewers,
): Promise<WorkflowState> {
  const first = await start(two, options);
  const returned = await decide(first.state, two, 'prepare', {
    actorId: 'preparer',
    outcome: 'rejected',
  });
  const next = await resubmitWorkflow(returned.state, two, input(overrides), makeDeps(reviewers));
  return (await decide(next.state, two, 'prepare', { actorId: 'preparer' }, reviewers)).state;
}

const refusalOf = (state: WorkflowState, actorId: string): Promise<string> =>
  decide(state, two, 'review', { actorId }, reviewers).then(
    () => 'accepted',
    (error: unknown) => (error as { code: string }).code,
  );

describe('maker-checker across cycles and revisions', () => {
  it('bars everyone who submitted any cycle from approving', async () => {
    const state = await secondCycle();
    expect(await refusalOf(state, 'author')).toBe('SEGREGATION_OF_DUTIES');
    expect(await refusalOf(state, 'colleague')).toBe('SEGREGATION_OF_DUTIES');
    expect(await refusalOf(state, 'reviewer')).toBe('accepted');
  });

  it('bars both the person who submits and the person it is submitted for', async () => {
    const { state } = await start(two, {
      ...reviewers,
      input: { submitterId: 'delegator', actingId: 'author' },
    });
    const prepared = await decide(state, two, 'prepare', { actorId: 'preparer' }, reviewers);
    expect(await refusalOf(prepared.state, 'author')).toBe('SEGREGATION_OF_DUTIES');
    expect(await refusalOf(prepared.state, 'delegator')).toBe('SEGREGATION_OF_DUTIES');
    expect(prepared.state.submitterId).toBe('delegator');
  });

  it('bars the submitters of the revisions this one follows', async () => {
    const { state } = await start(two, {
      ...reviewers,
      input: { submitterId: 'colleague', priorSubmitterIds: ['author'] },
    });
    const prepared = await decide(state, two, 'prepare', { actorId: 'preparer' }, reviewers);
    expect(await refusalOf(prepared.state, 'author')).toBe('SEGREGATION_OF_DUTIES');
  });

  it('leaves a step unassignable when every candidate has submitted a cycle', async () => {
    const options = { candidates: { prepare: ['preparer'], review: ['author'] } };
    const first = await start(two, options);
    const returned = await decide(first.state, two, 'prepare', {
      actorId: 'preparer',
      outcome: 'rejected',
    });
    const next = await resubmitWorkflow(returned.state, two, input(), makeDeps(options));
    const prepared = await decide(next.state, two, 'prepare', { actorId: 'preparer' }, options);
    expect(stepOf(prepared.state, 'review').status).toBe('unassignable');
  });

  it('keeps recall with the current submitter', async () => {
    const first = await start(two, reviewers);
    const returned = await decide(first.state, two, 'prepare', {
      actorId: 'preparer',
      outcome: 'rejected',
    });
    const next = await resubmitWorkflow(returned.state, two, input(), makeDeps(reviewers));
    expect(() => recallWorkflow(next.state, two, by('author'), makeDeps())).toThrow(
      expect.objectContaining({ rule: 'NOT_SUBMITTER' }),
    );
    expect(recallWorkflow(next.state, two, by('colleague'), makeDeps()).state.status).toBe(
      'closed',
    );
  });
});

describe('extra constraints across cycles', () => {
  const threePerson = [{ stepKey: 'review', actorNot: ['step:prepare.actor'] }];
  const shared: TestDepsOptions = {
    candidates: { prepare: ['preparer'], review: ['preparer', 'reviewer'] },
  };

  async function resubmitted(
    extra: ResubmitInput['extraConstraints'],
    published = two,
  ): Promise<WorkflowState> {
    const first = await start(two, { ...shared, input: { extraConstraints: threePerson } });
    const returned = await decide(first.state, two, 'prepare', {
      actorId: 'preparer',
      outcome: 'rejected',
    });
    return (
      await resubmitWorkflow(
        returned.state,
        published,
        input({ extraConstraints: extra }),
        makeDeps(shared),
      )
    ).state;
  }

  it('keeps a constraint the module does not repeat on resubmission', async () => {
    const state = await resubmitted(undefined);
    const prepared = await decide(state, two, 'prepare', { actorId: 'preparer' }, shared);
    expect(await refusalOf(prepared.state, 'preparer')).toBe('SEGREGATION_OF_DUTIES');
  });

  it('keeps a constraint when the module passes an empty list, and adds new ones', async () => {
    const state = await resubmitted([{ stepKey: 'prepare', actorNot: ['instance.submitter'] }]);
    expect(state.extraConstraints).toEqual([
      { stepKey: 'review', actorNot: ['step:prepare.actor'] },
      { stepKey: 'prepare', actorNot: ['instance.submitter'] },
    ]);
    expect((await resubmitted([])).extraConstraints).toEqual(threePerson);
  });

  it.each([
    ['the constrained step', definition(serial(step('prepare'), step('sign')))],
    ['the referenced step', definition(serial(step('draft'), review))],
  ])('fails loudly when the new template version no longer has %s', async (_name, published) => {
    await expect(resubmitted(undefined, published)).rejects.toMatchObject({
      code: 'TEMPLATE_INVALID',
    });
  });
});

describe('an extra constraint that could never take effect', () => {
  const both = definition([group('all', step('left'), step('right'))]);

  it.each([
    ['its own step', two, 'review', 'review'],
    ['a later step', two, 'prepare', 'review'],
    ['a step of the same parallel group', both, 'left', 'right'],
  ])('is refused when it names %s', async (_name, published, stepKey, referenced) => {
    await expect(
      start(published, {
        input: { extraConstraints: [{ stepKey, actorNot: [`step:${referenced}.actor`] }] },
      }),
    ).rejects.toThrow(/invalid reference/);
  });

  it.each([
    ['moved the referenced step later', definition(serial(review, step('prepare')))],
    [
      'put both steps in one parallel group',
      definition([group('all', step('prepare'), step('review'))]),
    ],
  ])('refuses a resubmission when the new version %s', async (_name, published) => {
    const first = await start(two, {
      ...reviewers,
      input: { extraConstraints: [{ stepKey: 'review', actorNot: ['step:prepare.actor'] }] },
    });
    const returned = await decide(first.state, two, 'prepare', {
      actorId: 'preparer',
      outcome: 'rejected',
    });
    await expect(
      resubmitWorkflow(returned.state, published, input(), makeDeps(reviewers)),
    ).rejects.toMatchObject({ code: 'TEMPLATE_INVALID' });
  });
});

describe('the organisation a decision is made for', () => {
  it('refuses a candidate who acts for another organisation', async () => {
    const { state } = await start(two);
    await expect(
      decide(state, two, 'prepare', { actorOrganisationId: 'org-b' }),
    ).rejects.toMatchObject({ rule: 'NOT_ASSIGNEE', status: 403 });
  });

  it('records the acting organisation on the decision', async () => {
    const { state } = await start(two);
    const decided = await decide(state, two, 'prepare');
    expect(decided.state.decisions[0]?.actorOrganisationId).toBe('org-a');
  });
});

describe('maker-checker naming the actor of an earlier step', () => {
  const chain = definition(
    serial(step('prepare'), step('review', { constraints: { actorNot: ['step:prepare.actor'] } })),
  );
  const people: TestDepsOptions = {
    candidates: { prepare: ['first', 'second'], review: ['first', 'second', 'third'] },
  };

  it('bars whoever acted on that step in any cycle, not only in this one', async () => {
    const opened = await start(chain, people);
    const returned = await decide(opened.state, chain, 'prepare', {
      actorId: 'first',
      outcome: 'rejected',
    });
    const next = await resubmitWorkflow(returned.state, chain, input(), makeDeps(people));
    const prepared = await decide(next.state, chain, 'prepare', { actorId: 'second' }, people);

    const refused = (actorId: string) =>
      decide(prepared.state, chain, 'review', { actorId }, people).then(
        () => null,
        (error: unknown) => (error as { code: string }).code,
      );

    expect(await refused('first')).toBe('SEGREGATION_OF_DUTIES');
    expect(await refused('second')).toBe('SEGREGATION_OF_DUTIES');
    expect(await refused('third')).toBeNull();
  });
});

describe('maker-checker across a new instance of the record', () => {
  const prepared = definition(
    serial(step('prepare'), step('review', { constraints: { actorNot: ['step:prepare.actor'] } })),
  );
  const people: TestDepsOptions = {
    candidates: { prepare: ['preparer'], review: ['earlier', 'reviewer'] },
  };

  async function reviewOpen(): Promise<WorkflowState> {
    const started = await start(prepared, {
      ...people,
      input: { priorActors: [{ stepKey: 'prepare', actorId: 'earlier', prepared: false }] },
    });
    return (await decide(started.state, prepared, 'prepare', { actorId: 'preparer' }, people))
      .state;
  }

  it('keeps a person who prepared an earlier instance from checking this one', async () => {
    const state = await reviewOpen();

    await expect(decide(state, prepared, 'review', { actorId: 'earlier' }, people)).rejects.toThrow(
      'A maker-checker rule forbids you from acting on this step.',
    );
    await expect(
      decide(state, prepared, 'review', { actorId: 'reviewer' }, people),
    ).resolves.toBeDefined();
  });

  it('remembers earlier actors in the instance that follows', async () => {
    const state = await reviewOpen();

    expect(state.priorActors).toEqual([
      { stepKey: 'prepare', actorId: 'earlier', prepared: false },
    ]);
  });
});

describe('whoever made an earlier instance', () => {
  const two = definition(
    serial(step('prepare'), step('review', { constraints: { actorNot: ['step:prepare.actor'] } })),
  );
  const openReview = async (prepared: boolean) => {
    const options = { candidates: { prepare: ['preparer'], review: ['earlier'] } };
    const before = await start(two, {
      ...options,
      input: { priorActors: [{ stepKey: 'draft', actorId: 'earlier', prepared }] },
    });
    const after = await decide(before.state, two, 'prepare', { actorId: 'preparer' }, options);
    return stepOf(after.state, 'review').status;
  };

  it('is barred by a rule about the preparing step, whatever the earlier template called it', async () => {
    await expect(openReview(true)).resolves.toBe('unassignable');
  });

  it('is not barred for a later step of that instance under another name', async () => {
    await expect(openReview(false)).resolves.toBe('open');
  });
});

describe('a resubmission on a version that renames the preparing step', () => {
  it('still bars whoever prepared the earlier cycle from checking it', async () => {
    const drafted = definition(serial(step('draft'), step('review')));
    const renamed = definition(
      serial(
        step('prepare'),
        step('review', { constraints: { actorNot: ['step:prepare.actor'] } }),
      ),
    );
    const options: TestDepsOptions = {
      candidates: { draft: ['maker'], prepare: ['preparer'], review: ['maker'] },
    };
    const first = await start(drafted, options);
    const made = await decide(first.state, drafted, 'draft', { actorId: 'maker' }, options);
    const returned = await decide(
      made.state,
      drafted,
      'review',
      { actorId: 'maker', outcome: 'rejected' },
      options,
    );
    const second = await resubmitWorkflow(
      returned.state,
      renamed,
      input({ templateVersion: 2 }),
      makeDeps(options),
    );

    const prepared = await decide(
      second.state,
      renamed,
      'prepare',
      { actorId: 'preparer' },
      options,
    );

    expect(stepOf(prepared.state, 'review').status).toBe('unassignable');
  });
});
