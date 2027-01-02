import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import { ProjectNotFoundError } from '../site.errors.js';
import { ReportComplianceService } from './report-compliance.service.js';

describe('the gap calendar of a project that is not there for the caller', () => {
  it('is refused before any report is read, whatever the route let through', async () => {
    const ofPeriod = vi.fn();
    const service = new ReportComplianceService({
      database: { withScope: (_scope, work) => work({} as never) },
      reports: { ofPeriod } as never,
      settings: { projectExists: () => Promise.resolve(false) } as never,
      calendar: { forTenant: vi.fn() },
    });
    const principal = { tenantId: 't', orgId: 'o', userId: 'u', assignments: [] };

    await expect(
      service.of(principal as unknown as Principal, 'p', {
        from: '2026-03-02',
        to: '2026-03-08',
      }),
    ).rejects.toBeInstanceOf(ProjectNotFoundError);
    expect(ofPeriod).not.toHaveBeenCalled();
  });
});
