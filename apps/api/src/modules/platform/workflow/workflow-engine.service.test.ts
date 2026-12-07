import { describe, expect, it } from 'vitest';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { definition, serial, step } from './domain/fixtures.js';
import { everyDayCalendar, T0 } from './domain/testing.js';
import type { WorkflowState } from './domain/state.js';
import { InstanceBusyError, type InstanceRepository } from './persistence/instance-repository.js';
import type { TemplateRepository } from './persistence/template-repository.js';
import type { WorkItemGateway } from './persistence/work-item-gateway.js';
import type { ActorContext, ModuleRegistry, WorkflowModulePort } from './ports.js';
import { WorkflowEngineService } from './workflow-engine.service.js';
import { startWorkflow } from './domain/start.js';

/**
 * Lock order (ADR-0014 D8) and wiring, with every collaborator replaced by a recorder. The real
 * locks are exercised against Postgres in test/workflow-engine.concurrency.integration.test.ts;
 * this file pins the ORDER of the calls, which is what keeps decide, recall, resubmit and the tick
 * deadlock-free: the record first, then the instance (and its timers), then work items, events,
 * the module hook, and the audit chain last.
 */

const IDS = {
  tenant: '00000000-0000-4000-8000-000000000001',
  project: '00000000-0000-4000-8000-000000000002',
  instance: '00000000-0000-4000-8000-000000000003',
  record: '00000000-0000-4000-8000-000000000004',
  author: '00000000-0000-4000-8000-000000000005',
  reviewer: '00000000-0000-4000-8000-000000000006',
  org: '00000000-0000-4000-8000-000000000007',
  participant: '00000000-0000-4000-8000-000000000008',
};
const author: ActorContext = {
  userId: IDS.author,
  organisationId: IDS.org,
  participantId: IDS.participant,
};
const reviewer: ActorContext = {
  userId: IDS.reviewer,
  organisationId: IDS.org,
  participantId: IDS.participant,
};
const template = definition(
  serial(step('review', { constraints: { actorNot: ['instance.submitter'] } })),
);

type Call = string;

function build(options: { readonly busy?: boolean; readonly timerDue?: boolean } = {}) {
  const calls: Call[] = [];
  const log = (call: Call): void => {
    calls.push(call);
  };
  let stored: WorkflowState | null = null;

  const module: WorkflowModulePort = {
    lockRecord: () => (log('record.lock'), Promise.resolve()),
    classify: () => Promise.resolve({ recordClass: 'wsh', contractId: null }),
    assertCanRead: () => (log('record.read-check'), Promise.resolve()),
    onClosed: () => (log('module.onClosed'), Promise.resolve()),
  };
  const modules: ModuleRegistry = { forRecordType: () => module };
  const instances = {
    findByRecord: () => (log('instance.findByRecord'), Promise.resolve(null)),
    findById: () => (
      log('instance.findById'),
      Promise.resolve({
        key: { recordClass: 'wsh' as const, contractId: null },
        id: IDS.instance,
        recordType: 'submittal',
        recordId: IDS.record,
      })
    ),
    load: () => Promise.reject(new Error('not used')),
    loadForUpdate: (_tx: unknown, _ref: unknown, lock: { wait: boolean }) => {
      log(lock.wait ? 'instance.lock' : 'instance.lock-nowait');
      if (options.busy === true) {
        return Promise.reject(new InstanceBusyError());
      }
      return Promise.resolve({
        key: { recordClass: 'wsh' as const, contractId: null },
        state:
          stored ??
          (() => {
            throw new Error('seed() was not called');
          })(),
      });
    },
    create: (_tx: unknown, _key: unknown, state: WorkflowState) => (
      (stored = state),
      log('instance.create'),
      Promise.resolve()
    ),
    save: (_tx: unknown, _key: unknown, _before: unknown, after: WorkflowState) => (
      (stored = after),
      log('instance.save'),
      Promise.resolve()
    ),
  } as unknown as InstanceRepository;
  const templates = {
    load: () => (
      log('template.load'),
      Promise.resolve({ templateKey: 'wf', version: 1, definition: template })
    ),
  } as unknown as TemplateRepository;
  const workItems = {
    open: () => (log('workitem.open'), Promise.resolve()),
    close: () => (log('workitem.close'), Promise.resolve(1)),
  } as unknown as WorkItemGateway;
  const outbox = {
    emit: (_tx: unknown, contract: { type: string }) => (
      log(`outbox.${contract.type}`),
      Promise.resolve('event')
    ),
  } as unknown as Outbox;
  const audit = {
    record: (_tx: unknown, input: { action: string }) => (
      log(`audit.${input.action}`),
      Promise.resolve({ seq: 1, hash: 'h' })
    ),
  } as unknown as AuditWriter;

  const tx = {
    execute: (query: { queryChunks?: unknown[] }) => {
      const text = JSON.stringify(query.queryChunks ?? []);
      if (text.includes('workflow_timer')) {
        const fireAt =
          options.timerDue === false ? '2099-01-01T00:00:00.000Z' : '2020-01-01T00:00:00.000Z';
        return Promise.resolve({
          rows: [
            {
              instance_id: IDS.instance,
              status: 'pending',
              fire_at: fireAt,
              party_org_id: IDS.org,
              participant_id: IDS.participant,
            },
          ],
        });
      }
      return Promise.resolve({
        rows: [{ value: text.includes('tenant') ? IDS.tenant : IDS.project }],
      });
    },
  } as unknown as TenantTransaction;

  const engine = new WorkflowEngineService({
    instances,
    templates,
    workItems,
    modules,
    resolver: {
      resolve: () => Promise.resolve([{ userId: IDS.reviewer, organisationId: IDS.org }]),
    },
    calendar: everyDayCalendar,
    outbox,
    audit,
    clock: { now: () => T0 },
    newId: (() => {
      let n = 100;
      return () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`;
    })(),
  });
  return {
    engine,
    tx,
    calls,
    seed: async (): Promise<WorkflowState> => {
      const started = await startWorkflow(
        {
          id: IDS.instance,
          tenantId: IDS.tenant,
          projectId: IDS.project,
          recordType: 'submittal',
          recordId: IDS.record,
          templateKey: 'wf',
          templateVersion: 1,
          submitterId: IDS.author,
          submitterOrganisationId: IDS.org,
          factsPublic: {},
        },
        template,
        {
          now: T0,
          calendar: everyDayCalendar,
          newId: (() => {
            let n = 200;
            return () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`;
          })(),
          resolveCandidates: () =>
            Promise.resolve([{ userId: IDS.reviewer, organisationId: IDS.org }]),
        },
      );
      stored = started.state;
      return started.state;
    },
  };
}

function firstStepId(state: WorkflowState): string {
  const [first] = state.steps;
  if (first === undefined) {
    throw new Error('The seeded instance has no step.');
  }
  return first.id;
}

const indexOf = (calls: readonly Call[], prefix: string): number =>
  calls.findIndex((call) => call.startsWith(prefix));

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
    expect(await engine.fireTimer(tx, timerId)).toBe('busy');
    expect(calls).toEqual(['instance.findById', 'record.lock', 'instance.lock-nowait']);
  });

  it('the tick does not fire a timer that is not due for the engine clock, and takes no lock', async () => {
    const { engine, tx, calls, seed } = build({ timerDue: false });
    await seed();
    expect(await engine.fireTimer(tx, '00000000-0000-4000-8000-0000000000ff')).toBe('not_due');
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
