/** Fitness: the worker can fire a timer of every record type that runs on the engine. */
import { describe, expect, it } from 'vitest';
import { createModuleSwitches, type ProductModuleId } from '@pm/contracts';
import { ModuleDisabledError } from '../platform/modules/module-disabled.error.js';
import { SUBMITTAL_TEMPLATE_KEY } from './document-control/submittals/domain/review-chain.js';
import { WIR_TEMPLATE_KEY } from './quality/inspections/inspection-chain.js';
import { NCR_CAPA_TEMPLATE_KEY } from './quality/ncr/ncr-chain.js';
import { VARIATION_TEMPLATE_KEY } from './variations/approval/variation.chain.js';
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
      registryWithout('quality', 'document-control', 'tendering').forRecordType('submittal'),
    ).toThrow(ModuleDisabledError);
  });

  it('registers every declared record type, with every module switched on', () => {
    expect(() => registryWithout()).not.toThrow();
  });

  it('declares every workflow key a module submits on, so a delegation can name it', () => {
    const registry = registryWithout();
    for (const key of [
      SUBMITTAL_TEMPLATE_KEY,
      WIR_TEMPLATE_KEY,
      NCR_CAPA_TEMPLATE_KEY,
      VARIATION_TEMPLATE_KEY,
    ]) {
      expect(registry.runs(key), key).toBe(true);
    }
  });
});
