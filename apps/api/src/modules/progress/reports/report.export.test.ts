import { decide, type Principal } from '@pm/policy';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExportSeat } from '../../exports/index.js';
import { setPlanLoader } from '../plan.resource.js';
import { progressReportExport } from './report.export.js';

const quiet = { info: () => undefined, error: () => undefined };

/** The auditor reads reports and takes no copy of them. */
const auditor = {
  userId: 'u',
  tenantId: 't',
  orgId: 'o',
  partyType: 'developer',
  hostTenant: true,
  clearances: [],
  assignments: [
    {
      roleId: 'read_only_auditor',
      scope: { level: 'project', projectId: 'p' },
      conditions: { disciplines: 'all', locations: 'all' },
    },
  ],
} as unknown as Principal;

const seat = { principal: auditor, projectId: 'p', scope: {} } as unknown as ExportSeat;

const dataset = progressReportExport({
  database: { withScope: () => Promise.reject(new Error('Nothing is read for a refused person.')) },
  policy: {},
  logger: quiet,
});

describe('the right to take a copy of a report', () => {
  afterEach(() => {
    setPlanLoader(undefined);
  });

  it('is asked beside the right to read it', async () => {
    setPlanLoader(() => Promise.resolve({ participates: true, mainContractors: ['m'] }));
    const resource = {
      tenantId: 't',
      projectId: 'p',
      ownerOrgId: 'm',
      resourceType: 'progress_report',
      dimensions: 'none',
    } as const;
    expect(
      decide({ principal: auditor, permission: 'progress_report:view', resource }).effect,
    ).toBe('allow');

    await expect(dataset.authorise(seat)).rejects.toMatchObject({ status: 403 });
  });
});
