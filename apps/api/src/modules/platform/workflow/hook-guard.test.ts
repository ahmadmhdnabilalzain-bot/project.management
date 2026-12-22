import { describe, expect, it } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { asRecordHook } from './hook-guard.js';
import { WorkflowEngineService } from './workflow-engine.service.js';

/** Every part is a stub that throws when used, so a call that passes the guard fails differently. */
const engine = new WorkflowEngineService(
  createStub<ConstructorParameters<typeof WorkflowEngineService>[0]>({
    audit: createStub({}),
    outbox: createStub({}),
    workItems: createStub({}),
    logger: createStub({}),
    moneyGuard: createStub({}),
    clock: createStub({}),
    newId: () => 'id',
  }),
);
const tx = createStub<TenantTransaction>({});
const command = {} as never;

describe('a write call made from a record hook', () => {
  it.each([
    ['submit', () => engine.submit(tx, command)],
    ['decide', () => engine.decide(tx, command)],
    ['resubmit', () => engine.resubmit(tx, command)],
    ['recall', () => engine.recall(tx, command)],
    ['withdraw', () => engine.withdraw(tx, command)],
    ['systemWithdraw', () => engine.systemWithdraw(tx, command)],
    ['fireTimer', () => engine.fireTimer(tx, 'timer', { accessLost: false })],
  ])('refuses %s', async (_name, call) => {
    await expect(asRecordHook<unknown>(call)).rejects.toThrow(
      'A record hook may not call the engine.',
    );
  });
});
