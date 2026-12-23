import { DomainError } from '../../../platform/errors/domain-error.js';
import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { decideStep } from './domain/decide.js';
import { definition, group, serial, step } from './domain/fixtures.js';
import type { Transition, WorkflowState } from './domain/state.js';
import { recallWorkflow } from './domain/recall.js';
import { makeDeps, start as started, stepOf } from './domain/testing.js';
import type { StepHookContext, WorkflowModulePort } from './ports.js';
import { runRecordHooks } from './record-hooks.js';

const tx = createStub<TenantTransaction>({});

/** A module that records every hook call, in order. */
function recorder() {
  const calls: string[] = [];
  const contexts: StepHookContext[] = [];
  const hook = (name: string) => (_tx: TenantTransaction, context: StepHookContext) => {
    calls.push(`${name}:${context.step.key}`);
    contexts.push(context);
    return Promise.resolve();
  };
  const module = createStub<WorkflowModulePort>({
    onStepOpened: hook('opened'),
    onStepDecided: hook('decided'),
    onStepCancelled: hook('cancelled'),
    onUnassignable: hook('unassignable'),
    onReturned: (_tx, event) => (calls.push(`returned:${event.outcome}`), Promise.resolve()),
    onClosed: (_tx, event) => (calls.push(`closed:${event.outcome}`), Promise.resolve(undefined)),
  });
  return { module, calls, contexts };
}

const chain = definition(serial(step('prepare'), step('review')));
const parallel = definition([group('all', step('civil'), step('mep'))]);

/** A parallel group needs two people: one person may not take both of its steps. */
const startedParallel = () => started(parallel, { candidates: { mep: ['second'] } });

const decided = (
  transition: Transition,
  template: typeof chain,
  key: string,
  outcome: 'approved' | 'approved_with_comments' | 'rejected' = 'approved',
  by = 'reviewer',
) =>
  decideStep(
    transition.state,
    template,
    {
      actorId: by,
      actorOrganisationId: 'org-a',
      stepId: stepOf(transition.state, key).id,
      outcome,
      comment: 'Wrong grid.',
    },
    makeDeps(),
  );

const run = (
  module: WorkflowModulePort,
  template: typeof chain,
  transition: Transition,
  before: WorkflowState | null = null,
) =>
  runRecordHooks(tx, {
    module,
    definition: template,
    before,
    transition,
    cause: { kind: 'system', scopedOrganisationId: 'org-a' },
    logger: { info: () => undefined, error: () => undefined },
  });

describe('the record hooks', () => {
  it('tells the module what closed before what opened', async () => {
    const { module, calls } = recorder();
    const transition = await decided(await started(chain), chain, 'prepare');

    await run(module, chain, { ...transition, effects: [...transition.effects].reverse() });

    expect(calls).toEqual(['decided:prepare', 'opened:review']);
  });

  it('gives a step hook the step and the decisions of the cycle', async () => {
    const { module, contexts } = recorder();
    const transition = await decided(await started(chain), chain, 'prepare');

    await run(module, chain, transition);

    expect(contexts[0]).toMatchObject({
      record: { type: transition.state.recordType, id: transition.state.recordId },
      instanceId: transition.state.id,
      cycle: 1,
      step: { key: 'prepare', status: 'decided', outcome: 'approved' },
      decisions: [{ stepKey: 'prepare', outcome: 'approved' }],
      group: null,
    });
  });

  it('gives every member of a parallel group and the result so far', async () => {
    const { module, contexts } = recorder();
    const first = await decided(
      await startedParallel(),
      parallel,
      'civil',
      'approved_with_comments',
    );
    const second = await decided(first, parallel, 'mep', 'approved', 'second');

    await run(module, parallel, second);

    expect(contexts[0]?.group).toMatchObject({
      key: expect.any(String) as string,
      steps: [
        { key: 'civil', outcome: 'approved_with_comments' },
        { key: 'mep', outcome: 'approved' },
      ],
      result: 'approved_with_comments',
    });
  });

  it('reports a return and the close, after the steps', async () => {
    const { module, calls } = recorder();
    const transition = await decided(await started(chain), chain, 'prepare', 'rejected');

    await run(module, chain, transition);

    expect(calls).toEqual(['decided:prepare', 'returned:rejected']);
  });

  it('calls onClosed when the instance closes', async () => {
    const { module, calls } = recorder();
    const first = await decided(await started(chain), chain, 'prepare');
    const last = await decided(first, chain, 'review');

    await run(module, chain, last);

    expect(calls).toEqual(['decided:review', 'closed:approved']);
  });

  it('works for a module that only implements onClosed', async () => {
    const onClosed = vi.fn(() => Promise.resolve(undefined));
    const module = { onClosed } as unknown as WorkflowModulePort;
    const first = await decided(await started(chain), chain, 'prepare');

    await run(module, chain, await decided(first, chain, 'review'));

    expect(onClosed).toHaveBeenCalledOnce();
  });

  it('refuses a follow-on, which the engine does not start yet', async () => {
    const module = {
      onClosed: () =>
        Promise.resolve({
          followOn: { templateKey: 'wf', recordRef: { type: 'x', id: 'y' }, factsPublic: {} },
        }),
    } as unknown as WorkflowModulePort;
    const first = await decided(await started(chain), chain, 'prepare');

    await expect(run(module, chain, await decided(first, chain, 'review'))).rejects.toThrow(
      'followOn',
    );
  });

  it('lets a failing hook fail the whole transition', async () => {
    const module = createStub<WorkflowModulePort>({
      onStepOpened: () => Promise.reject(new Error('the record cannot be shared')),
    });

    await expect(run(module, chain, await started(chain))).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      site: { hook: 'onStepOpened' },
      cause: { message: 'the record cannot be shared' },
    });
  });
});

describe('cancelled and unassignable steps', () => {
  const anyOf = definition([group('any', step('civil'), step('mep'))]);
  const startedAny = () => started(anyOf, { candidates: { mep: ['second'] } });
  const cancelled = (contexts: readonly StepHookContext[]) =>
    contexts.filter((context) => 'opened' in context);

  it('tells of the sibling a parallel "any" no longer needs', async () => {
    const { module, calls, contexts } = recorder();
    const before = await startedAny();
    const after = await decided(before, anyOf, 'civil');

    await run(module, anyOf, after, before.state);

    expect(calls).toContain('cancelled:mep');
    expect(cancelled(contexts)).toEqual([expect.objectContaining({ opened: true })]);
  });

  it('tells of the step a recall cancels', async () => {
    const { module, calls } = recorder();
    const before = await started(chain);
    const after = recallWorkflow(
      before.state,
      chain,
      {
        userId: before.state.submitterIds[0] ?? '',
        organisationId: before.state.submitterOrganisationId,
      },
      makeDeps(),
    );

    await run(module, chain, after, before.state);

    expect(calls).toEqual(['cancelled:prepare', 'closed:withdrawn']);
  });

  it('tells of a step nobody may take, and later that it never opened', async () => {
    const { module, calls, contexts } = recorder();
    const before = await started(chain, { candidates: { prepare: [] } });

    await run(module, chain, before);
    expect(calls).toEqual(['unassignable:prepare']);

    const after = recallWorkflow(
      before.state,
      chain,
      {
        userId: before.state.submitterIds[0] ?? '',
        organisationId: before.state.submitterOrganisationId,
      },
      makeDeps(),
    );
    await run(module, chain, after, before.state);

    expect(cancelled(contexts)).toEqual([expect.objectContaining({ opened: false })]);
  });
});

describe('the context of a hook', () => {
  it('carries the cause, and only the decisions of its own cycle', async () => {
    const { module, contexts } = recorder();
    const transition = await decided(await started(chain), chain, 'prepare');
    const secondCycle = {
      ...transition,
      state: {
        ...transition.state,
        cycle: 2,
        decisions: [
          ...transition.state.decisions,
          ...transition.state.decisions.map((made) => ({ ...made, cycle: 2, actorId: 'later' })),
        ],
      },
    };

    await run(module, chain, secondCycle);

    expect(contexts[0]?.cause).toEqual({ kind: 'system', scopedOrganisationId: 'org-a' });
    expect(contexts[0]?.cycle).toBe(2);
    expect(contexts[0]?.decisions.map((made) => made.actorId)).toEqual(['later']);
  });
});

describe('a hook that fails', () => {
  it('is logged once with identifiers only, and keeps the answer of a refusal', async () => {
    const refusal = new DomainError('CONFLICT', 409, 'The record is frozen.');
    const module = createStub<WorkflowModulePort>({
      onStepOpened: () => Promise.reject(refusal),
    });
    const transition = await started(chain);
    const error = vi.fn();
    const info = vi.fn();

    await expect(
      runRecordHooks(tx, {
        module,
        definition: chain,
        before: null,
        transition,
        cause: { kind: 'system', scopedOrganisationId: 'org-a' },
        logger: { info, error },
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409, cause: refusal });

    // An expected refusal is not an error of ours.
    expect(error).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0]?.[0]).toEqual({
      code: 'WORKFLOW_HOOK_FAILED',
      hook: 'onStepOpened',
      recordType: transition.state.recordType,
      recordId: transition.state.recordId,
      instanceId: transition.state.id,
      stepId: stepOf(transition.state, 'prepare').id,
      causeName: 'DomainError',
      causeCode: 'CONFLICT',
    });
  });
});
