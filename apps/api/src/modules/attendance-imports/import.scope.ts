import type { RequestScope } from '../../platform/database/scope-transaction.js';

export interface ImportCaller {
  readonly tenantId: string;
  readonly userId: string;
  /** The organisation the caller acts for: the owner of the device. */
  readonly orgId: string;
}

export const importScope = (caller: ImportCaller, projectId: string): RequestScope => ({
  tenantId: caller.tenantId,
  projectId,
  partyOrgId: caller.orgId,
});
