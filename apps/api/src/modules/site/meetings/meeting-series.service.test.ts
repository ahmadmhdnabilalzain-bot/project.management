import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MeetingGenerator } from './meeting-generator.js';
import type { MeetingRepository, MeetingRow } from './meeting.repository.js';
import { MeetingSeriesService } from './meeting-series.service.js';

const tx = null as unknown as TenantTransaction;
const ended = { seriesId: 's', projectId: 'p' } as MeetingRow;

const service = (upcoming: boolean) => {
  const generator = { allocate: vi.fn(), create: vi.fn() };
  const meetings = {
    series: vi
      .fn()
      .mockResolvedValue({ id: 's', recurrenceRrule: 'FREQ=WEEKLY', status: 'active' }),
    hasUpcoming: vi.fn().mockResolvedValue(upcoming),
  };
  const subject = new MeetingSeriesService(
    { withScope: vi.fn() },
    meetings as unknown as MeetingRepository,
    generator as unknown as MeetingGenerator,
    { find: vi.fn().mockResolvedValue({ timeZone: 'Asia/Dubai' }), projectExists: vi.fn() },
    { record: vi.fn() },
    { info: vi.fn() },
  );
  return { subject, generator };
};

describe('MeetingSeriesService.generateNext', () => {
  it('makes_no_meeting_while_one_still_stands_ahead', async () => {
    const { subject, generator } = service(true);
    await subject.generateNext(tx, 'u', ended);
    expect(generator.allocate).not.toHaveBeenCalled();
    expect(generator.create).not.toHaveBeenCalled();
  });
});
