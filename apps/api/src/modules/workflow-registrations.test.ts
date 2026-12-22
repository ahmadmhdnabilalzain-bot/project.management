/** Fitness: the worker can fire a timer of every record type that runs on the engine. */
import { describe, expect, it } from 'vitest';
import { createModuleSwitches } from '@pm/contracts';
import { workflowRegistry } from './workflow-registrations.js';

const logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

describe('the record modules of the worker', () => {
  it('registers every declared record type, with every module switched on', () => {
    expect(() =>
      workflowRegistry(
        createModuleSwitches({ name: 'test', disabledModules: () => [] }),
        undefined as never,
        logger,
      ),
    ).not.toThrow();
  });
});
