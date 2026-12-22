import { PROBLEM_CODES } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { isDatabaseUnavailable } from '../../../platform/database/unavailable.js';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** Reads in the session's tenant. A database that cannot be reached is a 503: nobody is signed out. */
export async function readInTenant<T>(
  database: Database,
  tenantId: string,
  query: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  try {
    return await database.withTenant(tenantId, query);
  } catch (error) {
    if (!isDatabaseUnavailable(error)) throw error;
    throw new DomainError(
      PROBLEM_CODES.serviceUnavailable,
      503,
      'The service is temporarily unavailable. Try again shortly.',
      { cause: error },
    );
  }
}
