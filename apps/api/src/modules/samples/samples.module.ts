import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule, IdempotencyService } from '../../platform/idempotency/index.js';
import {
  DocumentControlModule,
  MaterialSamplesRegistry,
  SubmittalDraftService,
  SubmittalRepository,
} from '../document-control/index.js';
import { SampleCommands } from './sample.commands.js';
import { sampleHooks } from './sample.hooks.js';
import { SampleRepository } from './sample.repository.js';
import { SampleService } from './sample.service.js';
import { SamplesController } from './samples.controller.js';

const CLOCK = Symbol('SAMPLES_CLOCK');

@Module({
  imports: [DocumentControlModule, IdempotencyModule],
  controllers: [SamplesController],
  providers: [
    { provide: CLOCK, useValue: systemClock },
    { provide: SampleRepository, useFactory: () => new SampleRepository() },
    {
      provide: SampleService,
      inject: [
        Database,
        SubmittalDraftService,
        SubmittalRepository,
        SampleRepository,
        AuditWriter,
        CLOCK,
        PinoLogger,
      ],
      useFactory: (
        database: Database,
        drafts: SubmittalDraftService,
        submittals: SubmittalRepository,
        samples: SampleRepository,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) => new SampleService({ database, drafts, submittals, samples, audit, clock, logger }),
    },
    {
      provide: SampleCommands,
      inject: [SampleService, IdempotencyService],
      useFactory: (samples: SampleService, idempotency: IdempotencyService) =>
        new SampleCommands(samples, idempotency),
    },
  ],
})
export class SamplesModule implements OnModuleInit {
  constructor(
    @Inject(MaterialSamplesRegistry) private readonly registry: MaterialSamplesRegistry,
    @Inject(SampleRepository) private readonly samples: SampleRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.registry.register(sampleHooks(this.samples, this.clock));
  }
}
