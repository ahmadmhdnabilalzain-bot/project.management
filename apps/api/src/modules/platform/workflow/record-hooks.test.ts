import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { decideStep } from './domain/decide.js';
import { definition, group, serial, step } from './domain/fixtures.js';
import type { Transition } from './domain/state.js';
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
      hasText: true,
    },
    makeDeps(),
  );

const run = (module: WorkflowModulePort, template: typeof chain, transition: Transition) =>
  runRecordHooks(tx, { module, definition: template, transition });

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

    await expect(run(module, chain, await started(chain))).rejects.toThrow('cannot be shared');
  });
});
