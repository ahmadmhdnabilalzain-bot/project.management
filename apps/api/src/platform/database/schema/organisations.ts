import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, envelopeColumns, inList, tenantIdColumn, tenantPolicy } from './common.js';
import { EMIRATES, PARTY_TYPES } from './tenancy-enums.js';

/**
 * A legal company that takes part in projects (spec 01 §4.2). In this slice an
 * organisation is a directory row owned by the tenant that created it; sharing
 * one organisation across tenants is out of scope (see the development guide).
 */
export const organisations = pgTable(
  'organisations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    legalNameEn: text('legal_name_en').notNull(),
    legalNameAr: text('legal_name_ar'),
    tradeLicenceNo: text('trade_licence_no'),
    licenceExpiry: date('licence_expiry', { mode: 'string' }),
    emirate: text('emirate'),
    trn: text('trn'),
    partyTypes: text('party_types').array().notNull(),
    parentOrgId: uuid('parent_org_id'),
    /** The host company of the tenant. Set once by the first-administrator command. */
    tenantOwned: boolean('tenant_owned').notNull().default(false),
    ...actorColumns(),
    ...envelopeColumns(),
  },
  (table) => [
    unique('organisations_tenant_id_id_unique').on(table.tenantId, table.id),
    // One live organisation per licence number within an emirate. Rows without a licence number, or
    // without an emirate (NULLs are distinct), are not constrained.
    uniqueIndex('organisations_emirate_licence_unique')
      .on(table.tenantId, table.emirate, table.tradeLicenceNo)
      .where(sql`${table.tradeLicenceNo} is not null and ${table.deletedAt} is null`),
    check(
      'organisations_tenant_owned_live',
      sql`not ${table.tenantOwned} or ${table.deletedAt} is null`,
    ),
    uniqueIndex('organisations_one_tenant_owned')
      .on(table.tenantId)
      .where(sql`${table.tenantOwned}`),
    index('organisations_tenant_id_idx').on(table.tenantId),
    index('organisations_parent_idx').on(table.tenantId, table.parentOrgId),
    foreignKey({
      name: 'organisations_parent_fk',
      columns: [table.tenantId, table.parentOrgId],
      foreignColumns: [table.tenantId, table.id],
    }),
    ...actorForeignKeys(table, 'organisations'),
    check('organisations_legal_name_en_not_blank', sql`length(btrim(${table.legalNameEn})) > 0`),
    check(
      'organisations_legal_name_ar_not_blank',
      sql`${table.legalNameAr} is null or length(btrim(${table.legalNameAr})) > 0`,
    ),
    check(
      'organisations_emirate_valid',
      sql`${table.emirate} is null or ${inList(table.emirate, EMIRATES)}`,
    ),
    check(
      'organisations_party_types_valid',
      sql`cardinality(${table.partyTypes}) >= 1 and ${table.partyTypes} <@ array[${sql.raw(
        PARTY_TYPES.map((type) => `'${type}'`).join(', '),
      )}]::text[]`,
    ),
    check(
      'organisations_not_own_parent',
      sql`${table.parentOrgId} is null or ${table.parentOrgId} <> ${table.id}`,
    ),
    check('organisations_version_positive', sql`${table.version} >= 1`),
    tenantPolicy(table),
  ],
).enableRLS();
