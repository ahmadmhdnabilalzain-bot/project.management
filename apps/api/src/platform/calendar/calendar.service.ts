import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { CalendarSettingsPort } from './calendar-settings.port.js';
import { WorkingCalendar } from './working-calendar.js';

/**
 * The calendar service (spec 01 section 6.6): the only code that calculates working days and so
 * the only code that calculates SLA due dates. Modules never keep weekend or holiday logic of
 * their own.
 *
 * It builds a fresh `WorkingCalendar` from the tenant's settings on every call and caches
 * nothing: a holiday announced by an admin must apply from that moment, with no release and no
 * stale cache (AC-32). Open the transaction with `withTenant` or `withScope`.
 */
export class CalendarService {
  constructor(private readonly settings: CalendarSettingsPort) {}

  async forTenant(transaction: TenantTransaction): Promise<WorkingCalendar> {
    return new WorkingCalendar(await this.settings.read(transaction));
  }
}
