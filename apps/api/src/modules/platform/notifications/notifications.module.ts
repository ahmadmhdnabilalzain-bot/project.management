import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import { systemClock } from '../../../platform/events/clock.js';
import { NotificationFeed } from './feed/notification-feed.js';
import { NotificationController } from './http/notification.controller.js';
import { MyWorkController } from './my-work/my-work.controller.js';
import { MyWork } from './my-work/my-work.service.js';
import {
  DelegatedWork,
  DelegationRepository,
  WorkflowEngineService,
  WorkflowModule,
} from '../workflow/index.js';
import { StepDecisionService } from '../workflow/step-decision.service.js';
import { NOTIFICATION_SOURCES, type NotificationSources } from './registration.js';

/**
 * In-app notifications and My Work (ADR-0015): the read API. What it can show is listed in
 * `modules/notification-sources.ts`, which the planner uses too.
 */
@Module({
  imports: [WorkflowModule],
  controllers: [NotificationController, MyWorkController],
  // The dashboard's sources of My Work and ball in court read through these.
  exports: [MyWork, NotificationFeed],
  providers: [
    {
      provide: MyWork,
      inject: [
        Database,
        PinoLogger,
        NOTIFICATION_SOURCES,
        WorkflowEngineService,
        StepDecisionService,
      ],
      useFactory: (
        database: Database,
        logger: PinoLogger,
        { switches, describers, workSources }: NotificationSources,
        engine: WorkflowEngineService,
        decisions: StepDecisionService,
      ): MyWork => {
        logger.setContext(MyWork.name);
        const clock = systemClock;
        const delegated = new DelegatedWork(engine, decisions, new DelegationRepository(), clock);
        return new MyWork({
          database,
          switches,
          describers,
          workSources,
          delegated,
          logger,
          clock,
        });
      },
    },
    {
      provide: NotificationFeed,
      inject: [Database, PinoLogger, NOTIFICATION_SOURCES],
      useFactory: (
        database: Database,
        logger: PinoLogger,
        sources: NotificationSources,
      ): NotificationFeed => {
        logger.setContext(NotificationFeed.name);
        return new NotificationFeed({ database, ...sources, logger });
      },
    },
  ],
})
export class NotificationsModule {}
