import type { CalendarSettingsPort } from './calendar-settings.port.js';
import { type CalendarRules, DEFAULT_WEEKEND } from './working-calendar.js';

/**
 * A fake of the read port for module tests: it returns the rules it was given and ignores the
 * transaction. Consumers (the engine, the meeting generator) test their SLA arithmetic against it
 * with explicit holidays, without a database.
 */
export class InMemoryCalendarSettings implements CalendarSettingsPort {
  constructor(private rules: CalendarRules = { weekendDays: DEFAULT_WEEKEND, holidays: [] }) {}

  /** Replaces the rules, as an admin entering a newly announced holiday would. */
  set(rules: CalendarRules): void {
    this.rules = rules;
  }

  read(): Promise<CalendarRules> {
    return Promise.resolve(this.rules);
  }
}
