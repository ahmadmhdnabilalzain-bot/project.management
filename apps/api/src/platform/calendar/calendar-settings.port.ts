import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { CalendarRules } from './working-calendar.js';

/**
 * The read port of the tenant calendar settings. A consumer (the engine's SLA clock, the meeting
 * generator, a notice period) depends on this interface, not on the tables, so tests use the
 * in-memory fake and the tables can move without touching them.
 *
 * The transaction must be opened for the tenant (`withTenant` or `withScope`): the TEN policy
 * limits every read to that tenant, so this port has no tenant argument and cannot read another's.
 */
export interface CalendarSettingsPort {
  /** The tenant's rules: its stored weekend (or Saturday and Sunday when it has none) and its holidays. */
  read(transaction: TenantTransaction): Promise<CalendarRules>;
}
