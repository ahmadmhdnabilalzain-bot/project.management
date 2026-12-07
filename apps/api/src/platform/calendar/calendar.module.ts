import { Global, Module } from '@nestjs/common';
import { CalendarService } from './calendar.service.js';
import { CALENDAR_SETTINGS } from './calendar.tokens.js';
import type { CalendarSettingsPort } from './calendar-settings.port.js';
import { DrizzleCalendarSettings } from './drizzle-calendar-settings.js';

/** Global, like numbering: any module injects `CalendarService` without importing this one. */
@Global()
@Module({
  providers: [
    { provide: CALENDAR_SETTINGS, useClass: DrizzleCalendarSettings },
    {
      provide: CalendarService,
      inject: [CALENDAR_SETTINGS],
      useFactory: (settings: CalendarSettingsPort): CalendarService =>
        new CalendarService(settings),
    },
  ],
  exports: [CalendarService],
})
export class CalendarModule {}
