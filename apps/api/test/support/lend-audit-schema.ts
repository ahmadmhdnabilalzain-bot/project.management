import type pg from 'pg';
import { applyUnit, migrationUnit } from './migration-stepping.js';

/** Takes out again what P-AUDITPRIV adds, so that the upgrade under test can add it. */
const UNDO = [
  'drop policy "private_rows" on "audit_event"',
  'drop function public.audit_chain_head()',
  'drop function public.audit_chain_hash(bigint)',
  'drop table "audit_release"',
  'alter table "audit_event" drop constraint "audit_event_release_needs_owner"',
  'alter table "audit_event" drop column "private_org_id", drop column "release_key"',
];

/**
 * For an upgrade test that seeds an older schema through today's services: gives that schema what
 * today's audit writer needs. Rows written meanwhile have no owner, so their hashes are those of
 * the older release. Call the returned function before the upgrade.
 */
export async function lendAuditSchema(owner: pg.Pool): Promise<() => Promise<void>> {
  await applyUnit(owner, migrationUnit('P-AUDITPRIV'));
  return () => applyUnit(owner, { stopBefore: 0, statements: UNDO });
}
