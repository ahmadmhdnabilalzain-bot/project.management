import { Inject, Module, type OnModuleInit, type Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../src/modules/platform/workflow/index.js';
import { WORKFLOW_RECORD_TYPES } from '../src/modules/platform/workflow/workflow.tokens.js';
import { Database } from '../src/platform/database/database.js';
import { InMemoryAttendanceRepository } from './support/in-memory-attendance-repository.js';
import { createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { testConfig } from './support/attachments-fixtures.js';

/**
 * The booted application, with one more record type declared than any module registers:
 * `submittal` is registered by document control, `wir` and `ncr` by quality, `variation` by
 * variations, `rfi` (a document control type) by nobody yet.
 * `submittal` is registered by document control, `wir` by quality and `authority_requirement` by
 * authority approvals, `rfi` (a document control type) by nobody yet.
 * `submittal` is registered by document control, `wir` by quality and `variation` and `deviation` by variations,
 * `rfi` (a document control type) by nobody yet.
 */
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function start(disabled: string, extra: Type<unknown>[] = []): Promise<WorkflowRegistry> {
  const config = testConfig({ MODULES_DISABLED: disabled });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(config), ...extra],
  })
    .overrideProvider(Database)
    .useValue(new InMemoryAttendanceRepository().database())
    .overrideProvider(WORKFLOW_RECORD_TYPES)
    .useValue(['submittal', 'variation', 'wir', 'ncr', 'rfi'])
    .useValue(['submittal', 'wir', 'authority_requirement', 'rfi'])
    .useValue(['deviation', 'submittal', 'variation', 'wir', 'rfi'])
    .compile();
  const app = moduleRef.createNestApplication(createFastifyAdapter(config));
  closers.push(() => app.close());
  await app.init();
  return app.get(WorkflowRegistry);
}

/** What a record module does: imports the engine, registers, and may submit. */
let engineSeen: WorkflowEngineService | undefined;

@Module({ imports: [WorkflowModule] })
class TestRecordModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly registry: WorkflowRegistry,
    @Inject(WorkflowEngineService) engine: WorkflowEngineService,
  ) {
    engineSeen = engine;
  }

  onModuleInit(): void {
    this.registry.register({
      recordType: 'rfi',
      module: {} as never,
      resolver: {} as never,
    });
  }
}

describe('the start of the application and the record modules', () => {
  it('starts when the module that owns the record type is switched off', async () => {
    const registry = await start('document-control,quality,tendering');

    expect(() => registry.forRecordType('submittal')).toThrow(
      'This module is not enabled on this installation.',
    );
  });

  it('does not start when an enabled record type has no module', async () => {
    await expect(start('')).rejects.toThrow('No module registered for the record types: rfi.');
  });

  it('gives a record module the registry and the engine', async () => {
    await start('', [TestRecordModule]);

    expect(engineSeen).toBeInstanceOf(WorkflowEngineService);
  });
});
