/**
 * What each module's tool asks its service for and what it passes on: the caller is the person
 * asking, the project is the open one, and no field beyond the listed ones leaves the module.
 */
import { describe, expect, it, vi } from 'vitest';
import { blockerListTool } from '../../../src/modules/blockers/blocker.assistant-tool.js';
import { rfiListTool } from '../../../src/modules/document-control/rfis/rfi.assistant-tool.js';
import { submittalListTool } from '../../../src/modules/document-control/submittals/submittal.assistant-tool.js';
import { inspectionListTool } from '../../../src/modules/quality/inspections/inspection.assistant-tool.js';
import { context } from './support.js';

const ASKER = context();
const { tenantId, userId, orgId, projectId, scope } = ASKER;
const caller = { tenantId, userId, orgId };
const NEXT = { at: '2027-01-01T00:00:00Z', id: 'x' };

const database = {
  withScope: vi.fn((_scope: unknown, work: (tx: never) => Promise<unknown>) => work('tx' as never)),
};

describe('the register tools', () => {
  it('lists requests for information with the asker’s filters and rights', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        {
          id: 'r1',
          ref: 'RFI-001',
          subject: 'Marble joint',
          state: 'open',
          dueOn: '2027-01-08',
          addressedOrgName: 'Consultant',
          ownerOrgName: 'Builder',
          question: 'never passed on',
        },
      ],
      next: NEXT,
    });

    const reading = await rfiListTool({ list }).read(ASKER, { overdue: true, waitingOnMe: true });

    expect(list).toHaveBeenCalledWith(caller, projectId, expect.anything(), {
      limit: 25,
      'filter[overdue]': 'true',
      'filter[waitingOn]': 'me',
    });
    expect(reading.more).toBe(true);
    expect(reading.records[0]).toMatchObject({
      recordType: 'rfi',
      ref: 'RFI-001',
      path: `/projects/${projectId}/document-control/rfis/r1`,
      dataClass: 'S1',
    });
    expect(JSON.stringify(reading)).not.toContain('never passed on');
  });

  it('lists submittals, and calls one without a number a draft', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        {
          id: 's1',
          ref: null,
          titleEn: null,
          titleAr: 'رخام',
          state: 'draft',
          reviewDueOn: null,
          resubmissionDueOn: null,
        },
      ],
      next: null,
    });

    const reading = await submittalListTool({ list }).read(ASKER, {
      search: 'marble',
      reviewLate: true,
    });

    expect(list).toHaveBeenCalledWith(caller, projectId, expect.anything(), {
      limit: 25,
      q: 'marble',
      'filter[review]': 'late',
    });
    expect(reading.more).toBe(false);
    expect(reading.records[0]).toMatchObject({ ref: 'Draft', title: 'رخام', facts: [] });
  });

  it('lists blockers inside the asker’s scope, without the cost flag', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        {
          id: 'b1',
          ref: 'BLK-001',
          titleEn: 'Ceiling',
          titleAr: null,
          status: 'open',
          neededBy: '2027-01-04',
          expectedClearDate: null,
          hasCost: true,
        },
      ],
      next: null,
    });

    const reading = await blockerListTool({ list }, database as never).read(ASKER, { late: true });

    expect(database.withScope).toHaveBeenCalledWith(scope, expect.any(Function));
    expect(list).toHaveBeenCalledWith(
      'tx',
      { principal: ASKER.principal, projectId },
      { limit: 25, role: undefined, late: true },
    );
    expect(JSON.stringify(reading)).not.toContain('hasCost');
  });

  it('lists inspections, which have no page to link to yet', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [{ id: 'i1', ref: 'WIR-001', status: 'submitted', scheduledFor: null }],
      next: null,
    });

    const reading = await inspectionListTool({ list }, database as never).read(ASKER, {
      status: 'submitted',
    });

    expect(list).toHaveBeenCalledWith(
      'tx',
      { principal: ASKER.principal, projectId },
      { status: 'submitted' },
      25,
    );
    expect(reading.records[0]).toMatchObject({ recordType: 'inspection_request', ref: 'WIR-001' });
    expect(reading.records[0]?.path).toBeUndefined();
  });
});
