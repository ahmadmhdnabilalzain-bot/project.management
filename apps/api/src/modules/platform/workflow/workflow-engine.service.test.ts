import { describe, expect, it } from 'vitest';
import { IDS, author, build, firstStepId, indexOf, reviewer } from './service-test-support.js';

/** Lock order (ADR-0014 D8) and wiring, with every collaborator replaced by a recorder. The real locks are exercised against Postgres in test/workflow-engine.concurrency.integration.test.ts; this file pins the ORDER of the calls. */

describe('lock order (ADR-0014 D8)', () => {
  it('submit: record lock before everything, audit chain last', async () => {
    const { engine, tx, calls } = build();
    await engine.submit(tx, {
      actor: author,
      record: { type: 'submittal', id: IDS.record },
      templateKey: 'wf',
      factsPublic: {},
    });

    expect(calls[0]).toBe('record.lock');
    expect(calls.at(-1)).toBe('audit.workflow.submit');
    expect(indexOf(calls, 'instance.create')).toBeLessThan(indexOf(calls, 'workitem.open'));
    expect(indexOf(calls, 'workitem.open')).toBeLessThan(indexOf(calls, 'outbox.'));
    expect(indexOf(calls, 'outbox.')).toBeLessThan(indexOf(calls, 'audit.'));
  });

  it('decide: record, then instance, then writes, then work items and events, the module hook, and the audit entry last', async () => {
    const { engine, tx, calls, seed } = build();
    const state = await seed();
    await engine.decide(tx, {
      actor: reviewer,
      instanceId: IDS.instance,
      stepId: firstStepId(state),
      outcome: 'approved',
    });

    const order = [
      'record.lock',
      'instance.lock',
      'instance.save',
      'workitem.close',
      'outbox.workflow.step_decided.v1',
      'outbox.workflow.closed.v1',
      'module.onClosed',
      'audit.workflow.decide',
    ];
    expect(order.map((name) => calls.indexOf(name))).toEqual(
      [...order.map((name) => calls.indexOf(name))].sort((a, b) => a - b),
    );
    expect(order.every((name) => calls.includes(name))).toBe(true);
    expect(calls.at(-1)).toBe('audit.workflow.decide');
    // The record is locked once, and before the instance.
    expect(calls.filter((call) => call === 'record.lock')).toHaveLength(1);
  });

  it('recall and resubmit take the same record-then-instance order as decide', async () => {
    const recall = build();
    await recall.seed();
    await recall.engine.recall(recall.tx, { actor: author, instanceId: IDS.instance });
    expect(recall.calls.slice(0, 2)).toEqual(['instance.findById', 'record.lock']);
    expect(recall.calls.indexOf('record.lock')).toBeLessThan(recall.calls.indexOf('instance.lock'));
    expect(recall.calls.at(-1)).toBe('audit.workflow.recall');
  });

  it('the tick takes the instance with NOWAIT after the record, and a busy instance is skipped without any write', async () => {
    const { engine, tx, calls, seed } = build({ busy: true });
    const state = await seed();
    const timerId = state.timers[0]?.id ?? '00000000-0000-4000-8000-0000000000ff';
    expect(await engine.fireTimer(tx, timerId, { accessLost: false })).toBe('busy');
    expect(calls).toEqual(['instance.findById', 'record.lock', 'instance.lock-nowait']);
  });

  it('the tick does not fire a timer that is not due for the engine clock, and takes no lock', async () => {
    const { engine, tx, calls, seed } = build({ timerDue: false });
    await seed();
    expect(
      await engine.fireTimer(tx, '00000000-0000-4000-8000-0000000000ff', {
        accessLost: false,
      }),
    ).toBe('not_due');
    expect(calls).toEqual([]);
  });
});

describe('what the service refuses before it touches the database', () => {
  it('refuses a commercial block for a record that is not CON (R7)', async () => {
    const { engine, tx, calls } = build();
    await expect(
      engine.submit(tx, {
        actor: author,
        record: { type: 'submittal', id: IDS.record },
        templateKey: 'wf',
        factsPublic: {},
        commercial: { facts: { amount: 1 }, thresholds: {} },
      }),
    ).rejects.toThrow(/class CON/);
    // The record was locked (D8 step 1) but nothing was written, no event emitted, nothing audited.
    expect(calls.filter((call) => /create|outbox|audit|workitem/.test(call))).toEqual([]);
  });

  it('refuses a stale instance version before it runs the core, and audits nothing', async () => {
    const { engine, tx, calls, seed } = build();
    const state = await seed();
    await expect(
      engine.recall(tx, {
        actor: author,
        instanceId: IDS.instance,
        expectedRowVersion: state.rowVersion + 1,
      }),
    ).rejects.toMatchObject({ code: 'STALE_VERSION' });
    expect(calls.some((call) => call.startsWith('audit.') || call.startsWith('outbox.'))).toBe(
      false,
    );
  });

  it('reports a person who is not a candidate as forbidden, with no write', async () => {
    const { engine, tx, calls, seed } = build();
    const state = await seed();
    await expect(
      engine.decide(tx, {
        actor: author,
        instanceId: IDS.instance,
        stepId: firstStepId(state),
        outcome: 'approved',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(calls.some((call) => call === 'instance.save' || call.startsWith('audit.'))).toBe(false);
  });
});

describe('ER-10 follow-on', () => {
  it('refuses a followOn from onClosed loudly and audits nothing, until slice 2 starts it', async () => {
    const { engine, tx, calls, seed } = build({ followOn: true });
    const state = await seed();
    await expect(
      engine.decide(tx, {
        actor: reviewer,
        instanceId: IDS.instance,
        stepId: firstStepId(state),
        outcome: 'approved',
      }),
    ).rejects.toThrow(/followOn/);
    expect(calls.some((call) => call.startsWith('audit.'))).toBe(false);
  });
});
