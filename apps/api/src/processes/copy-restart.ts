/**
 * An operator asks again for one canonical copy that stays queued, by the id of its file. It finds
 * the project and company from the request still in the outbox, or takes them from the caller once
 * retention has purged it. The work itself is `restartCanonicalCopy`, and every restart is audited.
 */
import { randomUUID } from 'node:crypto';
import { documentCanonicalCopyRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { AuditWriter } from '../platform/audit/audit-writer.js';
import { runWithRequestContext } from '../platform/context/request-context.js';
import type { Database } from '../platform/database/database.js';
import {
  readCanonicalCopy,
  restartCanonicalCopy,
} from '../platform/documents/jobs/request-canonical-copy.js';
import type { Outbox } from '../platform/events/outbox.js';

export interface CopyRequestLocation {
  readonly tenantId: string;
  readonly projectId: string;
  readonly companyId: string;
}

/** The latest request for the file that the outbox still holds. Read as `pm_relay`. */
export async function findCopyRequest(
  outboxReader: Pick<pg.Pool, 'query'>,
  attachmentId: string,
): Promise<CopyRequestLocation | undefined> {
  const { rows } = await outboxReader.query<{
    tenant_id: string;
    project_id: string;
    company_id: string;
  }>(
    `select tenant_id, project_id, payload->>'org_id' as company_id from outbox_event
      where event_type = $1 and payload->>'attachment_id' = $2
      order by seq desc limit 1`,
    [documentCanonicalCopyRequestedV1.type, attachmentId],
  );
  const [found] = rows;
  return (
    found && {
      tenantId: found.tenant_id,
      projectId: found.project_id,
      companyId: found.company_id,
    }
  );
}

export interface CopyRestartDependencies {
  /** The relay's login: it alone reads the outbox. */
  readonly outboxReader: Pick<pg.Pool, 'query'>;
  /** The application's login. */
  readonly database: Pick<Database, 'withScope' | 'client'>;
  readonly outbox: Outbox;
  readonly audit?: Pick<AuditWriter, 'record'>;
  /** Tests with several tenants only: an installation holds one (L-059). */
  readonly installationTenantId?: () => Promise<string | null>;
}

export interface CopyRestartRequest {
  readonly attachmentId: string;
  /** Both, when the outbox no longer holds the request. */
  readonly projectId?: string;
  readonly companyId?: string;
  readonly execute: boolean;
}

export interface CopyRestartReport {
  readonly executed: boolean;
  readonly restarted: boolean;
  /** `undefined` when the company has no copy job of this file. */
  readonly status: string | undefined;
}

async function installationTenant({ database }: CopyRestartDependencies): Promise<string | null> {
  const found = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  return found.rows[0]?.id ?? null;
}

async function locate(
  deps: CopyRestartDependencies,
  { attachmentId, projectId, companyId }: CopyRestartRequest,
): Promise<CopyRequestLocation> {
  if (projectId !== undefined && companyId !== undefined) {
    const tenantId = await (deps.installationTenantId ?? (() => installationTenant(deps)))();
    if (tenantId !== null) {
      return { tenantId, projectId, companyId };
    }
  }
  const location = await findCopyRequest(deps.outboxReader, attachmentId);
  if (location === undefined) {
    throw new Error(
      `The outbox holds no request for attachment ${attachmentId}: name its --project and --company.`,
    );
  }
  return location;
}

export async function restartCopy(
  deps: CopyRestartDependencies,
  request: CopyRestartRequest,
): Promise<CopyRestartReport> {
  const { attachmentId, execute } = request;
  const { tenantId, projectId, companyId } = await locate(deps, request);
  const audit = deps.audit ?? new AuditWriter();
  return runWithRequestContext({ requestId: `dead-letters-${randomUUID()}`, tenantId }, () =>
    deps.database.withScope({ tenantId, projectId, partyOrgId: companyId }, async (tx) => {
      const job = await readCanonicalCopy(tx, attachmentId);
      const restarted = execute && (await restartCanonicalCopy(tx, deps.outbox, attachmentId));
      if (restarted) {
        await audit.record(tx, {
          actorType: 'system',
          action: 'events.operator.canonical_copy_restart',
          after: { attachmentId, jobId: job?.jobId, projectId, companyId },
        });
      }
      return { executed: execute, restarted, status: job?.status };
    }),
  );
}
