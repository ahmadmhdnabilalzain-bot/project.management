/**
 * Files uploaded before their text was read get it too. Each turn asks for a few and remembers
 * nothing: a file that has a text job is never picked again, so the work stops and goes on where
 * it is. It acts as each company in turn, so row security decides what it sees and writes.
 */
import type { Database } from '../../../platform/database/database.js';
import {
  type DocumentTextRequest,
  requestDocumentText,
} from '../../../platform/documents/jobs/request-document-text.js';
import { errorClassName } from '../../../platform/events/consumers/error-sanitiser.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import type { JobContext, JobRun } from '../../../platform/jobs/define-job.js';
import { filesWithoutText, runners, type Runner } from './text-backfill.repository.js';

export interface TextBackfillOptions {
  /** The records whose files are searched. */
  readonly recordTypes: readonly string[];
  /** Files asked for in one turn: what the text consumer gets at once. */
  readonly limit: number;
  readonly tenantOf?: (database: Database) => Promise<string | undefined>;
}

interface Counts {
  asked: number;
  failed: number;
}

export function textBackfillRun(
  database: Database,
  outbox: Outbox,
  logger: EventLogger,
  { recordTypes, limit, tenantOf = tenantOfInstallation }: TextBackfillOptions,
): JobRun {
  /** One failure stays with its company or file: the others go on, and it is tried again. */
  const attempt = async (
    counts: Counts,
    where: Record<string, string>,
    work: () => Promise<void>,
  ): Promise<void> => {
    try {
      await work();
    } catch (error) {
      counts.failed += 1;
      logger.warn(
        { ...where, code: 'TEXT_BACKFILL_FAILED', cause: errorClassName(error) },
        'the text of an earlier file was not asked for; it is tried again at the next turn',
      );
    }
  };

  const serve = async (
    tenantId: string,
    runner: Runner,
    signal: AbortSignal,
    counts: Counts,
  ): Promise<void> => {
    const { projectId, organisationId } = runner;
    const scope = { tenantId, projectId, partyOrgId: organisationId };
    const files: readonly DocumentTextRequest[] = await database.withScope(scope, (tx) =>
      filesWithoutText(tx, runner, recordTypes, limit - counts.asked),
    );
    for (const file of files) {
      if (signal.aborted) return;
      await attempt(counts, { projectId, attachmentId: file.attachmentId }, async () => {
        await database.withScope(scope, (tx) => requestDocumentText(tx, outbox, file));
        counts.asked += 1;
      });
    }
  };

  return async ({ signal }: JobContext) => {
    const counts: Counts = { asked: 0, failed: 0 };
    const tenantId = await tenantOf(database);
    if (tenantId === undefined) {
      logger.warn({ job: 'documents.text-backfill' }, 'no single tenant: nothing asked for');
      return { ...counts };
    }
    for (const runner of await database.withTenant(tenantId, runners)) {
      if (signal.aborted || counts.asked >= limit) break;
      await attempt(counts, { projectId: runner.projectId }, () =>
        serve(tenantId, runner, signal, counts),
      );
    }
    return { ...counts };
  };
}
