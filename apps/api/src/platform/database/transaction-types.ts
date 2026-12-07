import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema/index.js';

export type AppDatabase = NodePgDatabase<typeof schema>;
export type TenantTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

/** A tenant id that is not a UUID is a programming error: tenant ids come from the server, not the client. */
export class InvalidTenantIdError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('A transaction scope requires a UUID tenant id.', options);
    this.name = 'InvalidTenantIdError';
  }
}
