import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { BriefSections } from '../../platform/briefs/brief-sections.js';
import { systemClock } from '../../platform/events/clock.js';
import { OwnerBriefController } from './owner-brief.controller.js';
import { OwnerBriefService } from './owner-brief.service.js';

/** The owner's weekly brief (design `client-decisions-and-owner-brief.md` §7). */
@Module({
  controllers: [OwnerBriefController],
  providers: [
    {
      provide: OwnerBriefService,
      inject: [BriefSections, PinoLogger],
      useFactory: (sections: BriefSections, logger: PinoLogger) => {
        logger.setContext(OwnerBriefService.name);
        return new OwnerBriefService({ sections, clock: systemClock, logger });
      },
    },
  ],
})
export class OwnerBriefModule {}
