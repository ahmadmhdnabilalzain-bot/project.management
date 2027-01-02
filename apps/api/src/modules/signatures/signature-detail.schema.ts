import type { ChannelFields } from '@pm/signature-core';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  foreignKey,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { APP_ROLE, GRT_POLICY_NAMES } from '../../platform/grants/grant-roles.js';
import { bytea, instant, isSha256, scopeColumns } from './signature-evidence.rules.js';
import { grtSignatureEvent, signatureEvent } from './signature-evidence.schema.js';
import { MAX_SNAPSHOT_BYTES } from './signature-limits.js';

/**
 * The private half of a signature (signatures design 10): what only the signer's company reads.
 * The tables of the shared half are in `signature-evidence.schema.ts`.
 */
/** The signer's company's own tenant and project scope and nothing of another company. */
const privateDetailPolicies = (
  events: string,
  table: {
    readonly tenantId: AnyPgColumn;
    readonly projectId: AnyPgColumn;
    readonly ownerOrgId: AnyPgColumn;
    readonly signatureEventId: AnyPgColumn;
  },
) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const own = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
  return [
    pgPolicy(GRT_POLICY_NAMES.scope, {
      as: 'permissive',
      for: 'all',
      to: APP_ROLE,
      using: scope,
      withCheck: scope,
    }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: APP_ROLE,
      using: own,
      withCheck: own,
    }),
    pgPolicy('signature_own_event_insert', {
      as: 'restrictive',
      for: 'insert',
      to: APP_ROLE,
      withCheck: sql`exists (select 1 from ${sql.raw(events)} e where e.tenant_id = ${table.tenantId} and e.id = ${table.signatureEventId} and e.signer_org_id = ${currentPartyOrgId})`,
    }),
  ];
};

/**
 * One row per signature event, written with it: what only the signer's company may read. The
 * envelope holds hashes of all of it, so the other holders of the record verify the seal without it.
 */
function detailTable(name: string, events: typeof grtSignatureEvent, eventsName: string) {
  return pgTable(
    name,
    {
      ...scopeColumns(),
      signatureEventId: uuid('signature_event_id').notNull(),
      ownerOrgId: uuid('owner_org_id').notNull(),
      /** The canonical bytes that were shown, to recompute `snapshotSha256`. */
      snapshot: bytea('snapshot').notNull(),
      channel: text('channel').$type<ChannelFields['channel']>().notNull(),
      appVersion: text('app_version').notNull(),
      clientPlatformClass: text('client_platform_class').notNull(),
      browserFamily: text('ua_browser_family').notNull(),
      osFamily: text('ua_os_family').notNull(),
      sidHash: text('sid_hash').notNull(),
      ipTruncated: text('ip_trunc').notNull(),
      /** Sealed under the signer's own data key, so that erasure destroys the key, not the row. */
      ipEncrypted: bytea('ip_enc').notNull(),
      installIdHmac: text('install_id_hmac').notNull(),
      deviceTime: instant('device_time').notNull(),
      geoEncrypted: bytea('geo_enc'),
      signerSnapshotEncrypted: bytea('signer_snapshot_enc').notNull(),
      /** The data key the envelope's column HMACs were made under, so a rotation cannot break them. */
      columnsHmacKeyId: uuid('columns_hmac_key_id').notNull(),
    },
    (table) => [
      primaryKey({ name: `${name}_pk`, columns: [table.tenantId, table.id] }),
      unique(`${name}_event_uq`).on(table.tenantId, table.signatureEventId),
      foreignKey({
        name: `${name}_event_fk`,
        columns: [
          table.tenantId,
          table.projectId,
          table.signatureEventId,
          table.recordType,
          table.recordId,
        ],
        foreignColumns: [
          events.tenantId,
          events.projectId,
          events.id,
          events.recordType,
          events.recordId,
        ],
      }).onDelete('restrict'),
      check(`${name}_sid`, isSha256(table.sidHash)),
      check(`${name}_channel`, sql`${table.channel} in ('web_bff', 'mobile_bearer')`),
      check(
        `${name}_snapshot_size`,
        sql`octet_length(${table.snapshot}) between 1 and ${sql.raw(String(MAX_SNAPSHOT_BYTES))}`,
      ),
      ...privateDetailPolicies(eventsName, table),
    ],
  ).enableRLS();
}

export const prvSignatureDetail = detailTable(
  'prv_signature_detail',
  grtSignatureEvent,
  'grt_signature_event',
);

/** The private half of a signature of a record every party reads. */
export const prvWshSignatureDetail = detailTable(
  'prv_wsh_signature_detail',
  signatureEvent,
  'signature_event',
);
