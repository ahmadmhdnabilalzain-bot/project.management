/**
 * What one caller may see of the hints. Every reader and every action goes through here, so the
 * switches, the revision's visibility and the reviewer's open step are asked in one place.
 */
import type { Hint } from '@pm/contracts';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { hintSubject, type HintSubject } from '../../document-control/submittals/hint-subject.js';
import { HintNotFoundError } from '../hints.errors.js';
import type { HintAccess } from '../hints.resources.js';
import { aiHintClauseRefs, aiHintFeedback, aiHints } from '../hints.schema.js';
import { type HintGateDependencies, hintsAreOn } from './hint-gates.js';

export interface HintCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly access: HintAccess;
}

export type HintRow = typeof aiHints.$inferSelect;

export interface HintReadingDependencies extends HintGateDependencies {
  readonly database: Pick<Database, 'withScope'>;
}

export const scopeOf = (caller: HintCaller, projectId: string) => ({
  tenantId: caller.tenantId,
  projectId,
  partyOrgId: caller.orgId,
});

/** An uploader's hints stay while the revision is seen; a reviewer's only while the step is open. */
export const readable = (row: HintRow, subject: HintSubject): boolean =>
  row.audience === 'uploader' || subject.awaitsCompany;

export class HintReader {
  constructor(private readonly deps: HintReadingDependencies) {}

  scoped<T>(
    caller: HintCaller,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.deps.database.withScope(scopeOf(caller, projectId), work);
  }

  /** The switches first, then the revision as this caller may see it. */
  async subject(
    tx: TenantTransaction,
    caller: HintCaller,
    projectId: string,
    revisionId: string,
    permission: Parameters<HintAccess>[0],
  ): Promise<HintSubject> {
    if (!(await hintsAreOn(tx, this.deps, projectId))) throw new HintNotFoundError();
    const subject = await hintSubject(tx, revisionId, caller.orgId);
    if (subject === undefined || !caller.access(permission, subject)) throw new HintNotFoundError();
    return subject;
  }

  /** The hints of a revision that this caller reads, oldest first. */
  async list(
    tx: TenantTransaction,
    caller: HintCaller,
    projectId: string,
    revisionId: string,
  ): Promise<Hint[]> {
    const subject = await this.subject(tx, caller, projectId, revisionId, 'ai_hint:view');
    const rows = await tx
      .select()
      .from(aiHints)
      .where(and(eq(aiHints.submittalRevisionId, revisionId), gt(aiHints.expiresAt, new Date())))
      .orderBy(asc(aiHints.createdAt), asc(aiHints.id));
    return this.views(
      tx,
      caller,
      rows.filter((row) => readable(row, subject)),
    );
  }

  /** One hint the caller reads now, with its revision; anything else is "not found". */
  async open(
    tx: TenantTransaction,
    caller: HintCaller,
    projectId: string,
    hintId: string,
    permission: Parameters<HintAccess>[0],
  ): Promise<{ row: HintRow; subject: HintSubject; view: Hint }> {
    const [row] = await tx
      .select()
      .from(aiHints)
      .where(and(eq(aiHints.id, hintId), gt(aiHints.expiresAt, new Date())));
    if (row === undefined) throw new HintNotFoundError();
    const subject = await this.subject(tx, caller, projectId, row.submittalRevisionId, permission);
    const [view] = readable(row, subject) ? await this.views(tx, caller, [row]) : [];
    if (view === undefined) throw new HintNotFoundError();
    return { row, subject, view };
  }

  private async views(
    tx: TenantTransaction,
    caller: HintCaller,
    rows: readonly HintRow[],
  ): Promise<Hint[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const refs = await tx
      .select()
      .from(aiHintClauseRefs)
      .where(inArray(aiHintClauseRefs.hintId, ids))
      .orderBy(asc(aiHintClauseRefs.clauseId));
    const mine = await tx
      .select({ hintId: aiHintFeedback.hintId, verdict: aiHintFeedback.verdict })
      .from(aiHintFeedback)
      .where(and(inArray(aiHintFeedback.hintId, ids), eq(aiHintFeedback.userId, caller.userId)));
    return rows.flatMap((row) => {
      // A check switched off by the people who run the installation hides its hints too.
      if (this.deps.stops.checks.has(row.checkId)) return [];
      const clauses = refs
        .filter((ref) => ref.hintId === row.id)
        .flatMap((ref) => {
          const clause = this.deps.corpus.find(ref.clauseId);
          // Another edition in the corpus now: the words shown would not be the words used.
          if (clause?.edition !== ref.edition) return [];
          return [clause];
        });
      // A hint whose source can no longer be shown is not shown.
      if (clauses.length === 0) return [];
      const verdict = mine.find((entry) => entry.hintId === row.id)?.verdict;
      return [
        {
          id: row.id,
          runId: row.runId,
          attachmentId: row.attachmentId,
          audience: row.audience,
          checkId: row.checkId,
          category: row.category,
          message: row.message,
          sheetRef: row.sheetRef,
          confidence: row.confidence,
          status: row.status,
          rowVersion: row.rowVersion,
          myVerdict: verdict === undefined || verdict === 'dismissed' ? null : verdict,
          clauses,
        },
      ];
    });
  }
}
