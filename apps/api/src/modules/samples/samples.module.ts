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
  SubmittalReviewRepository,
} from '../document-control/index.js';
import { CustodyController } from './register/custody/custody.controller.js';
import { CustodyRepository } from './register/custody/custody.repository.js';
import { CustodyService } from './register/custody/custody.service.js';
import { SamplePublication } from './register/publication.js';
import { RegisterController } from './register/register.controller.js';
import { RegisterRepository } from './register/register.repository.js';
import { RegisterService } from './register/register.service.js';
import { SampleCommands } from './sample.commands.js';
import { sampleHooks } from './sample.hooks.js';
import { SampleRepository } from './sample.repository.js';
import { SampleService } from './sample.service.js';
import { SamplesController } from './samples.controller.js';

const CLOCK = Symbol('SAMPLES_CLOCK');

@Module({
  imports: [DocumentControlModule, IdempotencyModule],
  controllers: [SamplesController, RegisterController, CustodyController],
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
        RegisterRepository,
        AuditWriter,
        CLOCK,
        PinoLogger,
      ],
      useFactory: (
        database: Database,
        drafts: SubmittalDraftService,
        submittals: SubmittalRepository,
        samples: SampleRepository,
        register: RegisterRepository,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) =>
        new SampleService({
          database,
          drafts,
          submittals,
          samples,
          register,
          audit,
          clock,
          logger,
        }),
    },
    { provide: RegisterRepository, useFactory: () => new RegisterRepository() },
    {
      provide: SamplePublication,
      inject: [
        SampleRepository,
        RegisterRepository,
        CustodyRepository,
        AuditWriter,
        CLOCK,
        PinoLogger,
      ],
      useFactory: (
        samples: SampleRepository,
        register: RegisterRepository,
        custody: CustodyRepository,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) =>
        new SamplePublication({
          samples,
          register,
          custody,
          reviews: new SubmittalReviewRepository(),
          audit,
          clock,
          logger,
        }),
    },
    {
      provide: RegisterService,
      inject: [Database, RegisterRepository, SubmittalRepository, AuditWriter, CLOCK, PinoLogger],
      useFactory: (
        database: Database,
        register: RegisterRepository,
        submittals: SubmittalRepository,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) => new RegisterService({ database, register, submittals, audit, clock, logger }),
    },
    { provide: CustodyRepository, useFactory: () => new CustodyRepository() },
    {
      provide: CustodyService,
      inject: [
        Database,
        IdempotencyService,
        RegisterRepository,
        CustodyRepository,
        SubmittalRepository,
        AuditWriter,
        CLOCK,
        PinoLogger,
      ],
      useFactory: (
        database: Database,
        idempotency: IdempotencyService,
        register: RegisterRepository,
        custody: CustodyRepository,
        submittals: SubmittalRepository,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) =>
        new CustodyService({
          database,
          idempotency,
          register,
          custody,
          submittals,
          audit,
          clock,
          logger,
        }),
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
    @Inject(SamplePublication) private readonly publication: SamplePublication,
    @Inject(RegisterRepository) private readonly register: RegisterRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.registry.register(sampleHooks(this.samples, this.publication, this.register, this.clock));
  }
}
