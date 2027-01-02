import { assertWhole, PayrollError } from './errors.js';

export interface TimeAllocation {
  readonly projectId: string;
  readonly locationId: string | null;
  readonly activityCode: string;
  readonly minutes: number;
}

export interface AllocationResult {
  readonly allocatedMinutes: number;
  readonly unallocatedMinutes: number;
}

/**
 * Checks how a day's worked minutes are booked to work (design §3). Booking has no effect on pay;
 * what is left over is shown as not allocated, and more than was worked is refused.
 */
export function checkAllocation(
  workedMinutes: number,
  allocations: readonly TimeAllocation[],
): AllocationResult {
  const seen = new Set<string>();
  let allocated = 0;
  for (const { projectId, locationId, activityCode, minutes } of allocations) {
    assertWhole(minutes, 'allocation.minutes');
    if (minutes === 0) throw new PayrollError('allocation.minutes', 'must be more than zero');
    const key = JSON.stringify([projectId, locationId, activityCode]);
    if (seen.has(key)) throw new PayrollError('allocation', 'names the same work twice');
    seen.add(key);
    allocated += minutes;
  }
  if (allocated > workedMinutes) {
    throw new PayrollError('allocation', 'books more time than was worked');
  }
  return { allocatedMinutes: allocated, unallocatedMinutes: workedMinutes - allocated };
}
