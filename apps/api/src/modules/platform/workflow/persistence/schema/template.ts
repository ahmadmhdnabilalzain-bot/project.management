import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { tenantIdColumn, tenantPolicy } from '../../../../../platform/database/schema/common.js';

/**
 * Immutable, versioned workflow definitions (ADR-0014 D1). Table class TEN: tenant-wide
 * configuration, isolated by the canonical `tenant_isolation` policy. A published row is never
 * edited: a trigger in the migration refuses UPDATE and DELETE for every role, and the
 * application role holds INSERT and SELECT only. A change is a new, higher version. The latest
 * version of a key is its highest `version`.
 *
 * `definition_hash` is the SHA-256 of the canonical JSON of `definition`, so two versions with
 * identical content are recognisable and a stored definition can be checked for tampering.
 */
export const workflowTemplateVersion = pgTable(
  'workflow_template_version',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    templateKey: text('template_key').notNull(),
    version: integer('version').notNull(),
    definition: jsonb('definition').notNull(),
    definitionHash: text('definition_hash').notNull(),
    publishedBy: uuid('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Target of the composite foreign key every instance table holds.
    unique('workflow_template_version_key_uq').on(table.tenantId, table.templateKey, table.version),
    index('workflow_template_version_tenant_idx').on(table.tenantId),
    check('workflow_template_version_version_positive', sql`${table.version} >= 1`),
    check('workflow_template_version_hash_valid', sql`${table.definitionHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'workflow_template_version_key_valid',
      sql`${table.templateKey} ~ '^[a-z0-9][a-z0-9._-]{0,63}$'`,
    ),
    tenantPolicy(table),
  ],
).enableRLS();
