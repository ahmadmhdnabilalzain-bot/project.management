import { MoneyGuard } from '../../../platform/money-guard/money-guard.service.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { definition, serial, step } from './domain/fixtures.js';
import { everyDayCalendar, T0 } from './domain/testing.js';
import type { WorkflowState } from './domain/state.js';
import { InstanceBusyError, type InstanceRepository } from './persistence/instance-repository.js';
import type { TemplateRepository } from './persistence/template-repository.js';
import type { WorkItemGateway } from './persistence/work-item-gateway.js';
import type {
  ActorContext,
  ModuleRegistry,
  SignatureVerifier,
  WorkflowModulePort,
} from './ports.js';
import { WorkflowEngineService } from './workflow-engine.service.js';
import { startWorkflow } from './domain/start.js';

/**
 * Lock order (ADR-0014 D8) and wiring, with every collaborator replaced by a recorder. The real
 * locks are exercised against Postgres in test/workflow-engine.concurrency.integration.test.ts;
 * this file pins the ORDER of the calls, which is what keeps decide, recall, resubmit and the tick
 * deadlock-free: the record first, then the instance (and its timers), then work items, events,
 * the module hook, and the audit chain last.
 */

export const IDS = {
  tenant: '00000000-0000-4000-8000-000000000001',
  project: '00000000-0000-4000-8000-000000000002',
  instance: '00000000-0000-4000-8000-000000000003',
  record: '00000000-0000-4000-8000-000000000004',
  author: '00000000-0000-4000-8000-000000000005',
  reviewer: '00000000-0000-4000-8000-000000000006',
  org: '00000000-0000-4000-8000-000000000007',
  participant: '00000000-0000-4000-8000-000000000008',
};
export const author: ActorContext = {
  userId: IDS.author,
  organisationId: IDS.org,
  participantId: IDS.participant,
};
export const reviewer: ActorContext = {
  userId: IDS.reviewer,
  organisationId: IDS.org,
  participantId: IDS.participant,
};
export const otherOrg: ActorContext = {
  userId: '00000000-0000-4000-8000-000000000009',
  organisationId: '00000000-0000-4000-8000-00000000000a',
  participantId: IDS.participant,
};
const template = definition(
  serial(step('review', { constraints: { actorNot: ['instance.submitter'] } })),
);

export type Call = string;

export function build(
  options: {
    readonly busy?: boolean;
    readonly timerDue?: boolean;
    readonly signatures?: SignatureVerifier;
    readonly followOn?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const log = (call: Call): void => {
    calls.push(call);
  };
  let stored: WorkflowState | null = null;

  const module: WorkflowModulePort = {
    lockRecord: () => (log('record.lock'), Promise.resolve()),
    classify: () => Promise.resolve({ recordClass: 'wsh', contractId: null }),
    assertCanRead: () => (log('record.read-check'), Promise.resolve()),
    policyResource: () => Promise.resolve({ confidential: false }),
    onClosed: () => {
      log('module.onClosed');
      return Promise.resolve(
        options.followOn === true
          ? {
              followOn: {
                templateKey: 'wf',
                recordRef: { type: 'handover', id: IDS.record },
                factsPublic: {},
              },
            }
          : undefined,
      );
    },
  };
  const modules: ModuleRegistry = { forRecordType: () => module };
  const instances = {
    listByRecord: () => (log('instance.listByRecord'), Promise.resolve([])),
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
    load: (_tx: unknown, _key: unknown, version?: number) => (
      log(version === undefined ? 'template.load:latest' : `template.load:v${String(version)}`),
      Promise.resolve({ templateKey: 'wf', version: version ?? 1, definition: template })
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
    moneyGuard: new MoneyGuard({ warn: () => undefined }),
    logger: { info: () => undefined, error: () => undefined },
    instances,
    templates,
    workItems,
    modules,
    ...(options.signatures === undefined ? {} : { signatures: options.signatures }),
    resolver: {
      resolve: () => Promise.resolve([{ userId: IDS.reviewer, organisationId: IDS.org }]),
    },
    calendars: { forTransaction: () => Promise.resolve(everyDayCalendar) },
    outbox,
    audit,
    clock: { now: () => T0 },
    timerTime: () => Promise.resolve(T0),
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

export function firstStepId(state: WorkflowState): string {
  const [first] = state.steps;
  if (first === undefined) {
    throw new Error('The seeded instance has no step.');
  }
  return first.id;
}

export const indexOf = (calls: readonly Call[], prefix: string): number =>
  calls.findIndex((call) => call.startsWith(prefix));
