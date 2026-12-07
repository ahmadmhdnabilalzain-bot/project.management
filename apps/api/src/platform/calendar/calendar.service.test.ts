import { describe, expect, it } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { CalendarService } from './calendar.service.js';
import { civilDate } from './civil-date.js';
import { InMemoryCalendarSettings } from './in-memory-calendar-settings.js';

const transaction = createStub<TenantTransaction>({});
const d = civilDate;

describe('CalendarService', () => {
  it('builds the default calendar (Saturday and Sunday off, no holidays) from default settings', async () => {
    const service = new CalendarService(new InMemoryCalendarSettings());
    const calendar = await service.forTenant(transaction);
    expect(calendar.isWorkingDay(d('2026-12-11'))).toBe(true);
    expect(calendar.isWorkingDay(d('2026-12-12'))).toBe(false);
  });

  it('applies a holiday the moment it is entered, with no cache between calls', async () => {
    const settings = new InMemoryCalendarSettings();
    const service = new CalendarService(settings);
    const before = await service.forTenant(transaction);
    expect(before.addWorkingDays(d('2026-12-08'), 1)).toBe('2026-12-09');

    // An admin enters a newly announced holiday on Wednesday 9 December (AC-32).
    settings.set({ weekendDays: [6, 7], holidays: ['2026-12-09'] });

    const after = await service.forTenant(transaction);
    expect(after.addWorkingDays(d('2026-12-08'), 1)).toBe('2026-12-10');
    // The calendar handed out earlier is immutable and unchanged.
    expect(before.addWorkingDays(d('2026-12-08'), 1)).toBe('2026-12-09');
  });

  it('passes the caller transaction to the port, so the tenant policy decides what is read', async () => {
    let seen: TenantTransaction | undefined;
    const service = new CalendarService({
      read: (tx) => {
        seen = tx;
        return Promise.resolve({ weekendDays: [6, 7], holidays: [] });
      },
    });
    await service.forTenant(transaction);
    expect(seen).toBe(transaction);
  });

  it('lets an invalid setting fail loudly and never falls back to the default', async () => {
    const service = new CalendarService({
      read: () => Promise.resolve({ weekendDays: [1, 2, 3, 4, 5, 6, 7], holidays: [] }),
    });
    await expect(service.forTenant(transaction)).rejects.toThrow('no working day');
  });
});
