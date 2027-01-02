/** Fitness: the worker can fire a timer of every record type that runs on the engine. */
import { describe, expect, it } from 'vitest';
import { createModuleSwitches, type ProductModuleId } from '@pm/contracts';
import { ModuleDisabledError } from '../platform/modules/module-disabled.error.js';
import { SubmittalWorkflow } from './document-control/submittals/submittal.workflow.js';
import { workflowRegistry } from './workflow-registrations.js';

const logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

const registryWithout = (...disabled: ProductModuleId[]) =>
  workflowRegistry(
    createModuleSwitches({ name: 'test', disabledModules: () => disabled }),
    undefined as never,
    logger,
  );

describe('the record modules of the worker', () => {
  it('knows a submittal, and refuses it once document control is switched off', () => {
    expect(registryWithout().forRecordType('submittal')).toBeInstanceOf(SubmittalWorkflow);
    expect(() =>
      registryWithout('quality', 'client-decisions', 'tendering', 'document-control').forRecordType(
        'submittal',
      ),
    ).toThrow(ModuleDisabledError);
  });

  it('registers every declared record type, with every module switched on', () => {
    expect(() => registryWithout()).not.toThrow();
  });
});
