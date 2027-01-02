/** The checks of a scan that need no database; the rest runs through real sessions. */
import { describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { DrawingScanService, type DrawingScanDependencies } from './drawing-qr.service.js';
import { newScanToken } from './scan-token.js';

vi.mock('./drawing-qr.repository.js', () => ({
  findScanTarget: () => Promise.resolve({ projectId: 'project', revisionId: 'revision' }),
}));

const caller = { tenantId: 'tenant', userId: 'user', orgId: 'acting-company' };

function service(seatCompany: string, drawingsOn = true) {
  const warn = vi.fn();
  const withScope = vi.fn();
  const deps: DrawingScanDependencies = {
    database: { withTenant: (_tenant, work) => work({} as never), withScope },
    seatOf: () => Promise.resolve({ principal: { orgId: seatCompany } } as never),
    audit: new AuditWriter(),
    policy: {},
    logger: { warn },
    switches: { isResourceEnabled: () => drawingsOn },
  };
  return { scans: new DrawingScanService(deps), warn, withScope };
}

describe('a scan', () => {
  it('does not use the seat a person holds for another company than they act for', async () => {
    const { scans, warn, withScope } = service('other-company');
    const token = newScanToken();

    await expect(scans.scan(caller, token)).rejects.toMatchObject({ status: 404 });

    expect(withScope).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'qr.verification_failed', reason: 'denied' }),
      expect.any(String),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(token);
  });

  it('opens nothing while drawings are switched off', async () => {
    const { scans, withScope } = service('acting-company', false);

    await expect(scans.scan(caller, newScanToken())).rejects.toMatchObject({ status: 404 });

    expect(withScope).not.toHaveBeenCalled();
  });
});
