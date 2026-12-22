import { describe, expect, it } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { step } from './domain/fixtures.js';
import type { AssigneeResolver, WorkflowModulePort } from './ports.js';
import { WorkflowPortMissingError } from './missing-ports.js';
import { WorkflowRegistry } from './workflow-registry.js';

const registration = (recordType: string, userId = 'u1') => ({
  recordType,
  module: createStub<WorkflowModulePort>({}),
  resolver: createStub<AssigneeResolver>({
    resolve: () => Promise.resolve([{ userId, organisationId: 'org-a' }]),
  }),
});

const context = (recordType: string) => ({
  recordType,
  instanceId: 'i',
  projectId: 'p',
  cycle: 1,
  factsPublic: {},
});

const tx = createStub<TenantTransaction>({});

describe('the workflow registry', () => {
  it('gives each record type its own module and resolver', async () => {
    const registry = new WorkflowRegistry(['submittal', 'ncr']);
    const submittal = registration('submittal', 'engineer');
    registry.register(submittal);
    registry.register(registration('ncr', 'inspector'));

    expect(registry.forRecordType('submittal')).toBe(submittal.module);
    await expect(registry.resolve(tx, step('review'), context('ncr'))).resolves.toMatchObject([
      { userId: 'inspector' },
    ]);
  });

  it('refuses a record type registered twice', () => {
    const registry = new WorkflowRegistry(['submittal']);
    registry.register(registration('submittal'));

    expect(() => {
      registry.register(registration('submittal'));
    }).toThrow('registered twice');
  });

  it('refuses a record type that is not declared to run on the engine', () => {
    const registry = new WorkflowRegistry([]);

    expect(() => {
      registry.register(registration('submittal'));
    }).toThrow('not declared');
  });

  it('fails the start when a declared record type has no module', () => {
    const registry = new WorkflowRegistry(['submittal', 'ncr']);
    registry.register(registration('ncr'));

    expect(() => {
      registry.assertComplete();
    }).toThrow('submittal');
  });

  it('accepts no registration after the start', () => {
    const registry = new WorkflowRegistry(['submittal']);
    registry.register(registration('submittal'));
    registry.assertComplete();

    expect(() => {
      registry.register(registration('submittal'));
    }).toThrow('after start-up');
  });

  it('answers 503 for a record type nothing registered, naming it', async () => {
    const registry = new WorkflowRegistry([]);

    expect(() => {
      registry.forRecordType('submittal');
    }).toThrow(WorkflowPortMissingError);
    await expect(registry.resolve(tx, step('review'), context('submittal'))).rejects.toMatchObject({
      status: 503,
    });
  });
});
