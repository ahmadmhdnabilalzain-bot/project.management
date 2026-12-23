import { sql } from 'drizzle-orm';
import { boolean, check, pgTable } from 'drizzle-orm/pg-core';

/**
 * The one setting row of this installation (L-059): a global table with exactly one row, which the
 * migration writes. No runtime role has a grant on it; the `installation_*` definer functions
 * read and lock it (see migration 0024).
 */
export const installation = pgTable(
  'installation',
  {
    singleton: boolean('singleton').primaryKey().default(true),
    /** Off everywhere. Only `local`, `demo` and test databases may turn it on. */
    multipleTenantsAllowed: boolean('multiple_tenants_allowed').notNull().default(false),
    /** Whether demo records may be written. Set only while the installation is empty. */
    demo: boolean('demo').notNull().default(false),
  },
  (table) => [check('installation_single_row', sql`${table.singleton}`)],
);
