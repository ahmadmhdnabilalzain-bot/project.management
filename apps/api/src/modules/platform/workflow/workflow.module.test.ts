import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';
import { missingSignatureVerifier } from './missing-ports.js';
import type { SignatureVerifier } from './ports.js';
import { WorkflowModule } from './workflow.module.js';
import { WorkflowRegistry } from './workflow-registry.js';

const verifier: SignatureVerifier = { verify: () => Promise.resolve() };

function warningsAtStart(signatures: SignatureVerifier): unknown[] {
  const warnings: unknown[] = [];
  const logger = {
    info: () => undefined,
    warn: (fields: unknown) => warnings.push(fields),
  } as unknown as PinoLogger;
  new WorkflowModule(
    new WorkflowRegistry([], () => true),
    signatures,
    logger,
  ).onApplicationBootstrap();
  return warnings;
}

describe('the start of the workflow module', () => {
  it('names the parts that are not connected', () => {
    expect(warningsAtStart(missingSignatureVerifier)).toEqual([
      { missing: ['record module', 'signature verifier'] },
    ]);
  });

  it('names only what is really missing', () => {
    expect(warningsAtStart(verifier)).toEqual([{ missing: ['record module'] }]);
  });
});

describe('a record type declared and left without a module', () => {
  it('stops the start', () => {
    const module = new WorkflowModule(new WorkflowRegistry(['submittal'], () => true), verifier, {
      info: () => undefined,
      warn: () => undefined,
    } as unknown as PinoLogger);

    expect(() => {
      module.onApplicationBootstrap();
    }).toThrow('No module registered for the record types: submittal.');
  });
});
