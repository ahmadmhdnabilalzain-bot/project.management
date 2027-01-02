/** Reads and writes of the checks. Every call runs inside `withScope`. */
import { type PrecheckKey, type PrecheckSetting, precheckSettingSchema } from '@pm/contracts';
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { grtAttachments } from '../../../../platform/database/schema/attachments.js';
import { participants } from '../../../../platform/database/schema/participants.js';
import { projects } from '../../../../platform/database/schema/projects.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { drawingRevisions, drawings } from '../../register/drawings.schema.js';
import { submittalRevisions } from '../submittal.schema.js';
import { DEFAULT_SETTINGS } from './precheck-defaults.js';
import { precheckSettings, submittalPrecheckResults } from './precheck.schema.js';

export type StoredResult = typeof submittalPrecheckResults.$inferSelect;
export type NewResult = typeof submittalPrecheckResults.$inferInsert;

export interface UploadedFile {
  readonly id: string;
  readonly filename: string;
  readonly contentType: string;
  readonly storageKey: string;
  readonly sha256: string | null;
}

/** One setting per check: the project's, or else the default. */
export async function settingsOf(
  tx: TenantTransaction,
  projectId: string,
): Promise<readonly PrecheckSetting[]> {
  const rows = await tx
    .select()
    .from(precheckSettings)
    .where(eq(precheckSettings.projectId, projectId));
  return DEFAULT_SETTINGS.map((standard) => {
    const row = rows.find((each) => each.checkKey === standard.checkKey);
    if (row === undefined) return standard;
    const { checkKey, enabled, severity, kinds, params } = row;
    return precheckSettingSchema.parse({ checkKey, enabled, severity, kinds, params });
  });
}

export async function saveSetting(
  tx: TenantTransaction,
  scope: { tenantId: string; projectId: string; userId: string },
  setting: PrecheckSetting,
): Promise<void> {
  const { checkKey, enabled, severity, kinds, params } = setting;
  const values = { enabled, severity, kinds, params, updatedBy: scope.userId };
  await tx
    .insert(precheckSettings)
    .values({
      ...values,
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      checkKey,
      createdBy: scope.userId,
    })
    .onConflictDoUpdate({
      target: [precheckSettings.tenantId, precheckSettings.projectId, precheckSettings.checkKey],
      set: { ...values, updatedAt: sql`now()` },
    });
}

export const filesByIds = (
  tx: TenantTransaction,
  ids: readonly string[],
): Promise<UploadedFile[]> =>
  ids.length === 0
    ? Promise.resolve([])
    : tx
        .select({
          id: grtAttachments.id,
          filename: grtAttachments.originalFilename,
          contentType: grtAttachments.declaredContentType,
          storageKey: grtAttachments.storageKey,
          sha256: grtAttachments.sha256,
        })
        .from(grtAttachments)
        .where(inArray(grtAttachments.id, [...ids]));

/** Sheets that were issued: the one in force, and those it or a closed project replaced. */
const issuedSheet = or(
  eq(drawingRevisions.container, 'published'),
  and(
    eq(drawingRevisions.container, 'archived'),
    inArray(drawingRevisions.archiveReason, ['superseded', 'project_closed']),
  ),
);

/**
 * What the register says of the drawing named: the marking of its latest issued sheet. A sheet
 * still under review or sent back says nothing, and neither does one of the revision being checked.
 */
export async function registeredMarking(
  tx: TenantTransaction,
  {
    projectId,
    drawingRef,
    ownRevisionId,
  }: { projectId: string; drawingRef: string; ownRevisionId: string },
): Promise<string | null> {
  const [row] = await tx
    .select({ marking: drawingRevisions.sheetRevision })
    .from(drawingRevisions)
    .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
    .where(
      and(
        eq(drawings.projectId, projectId),
        sql`upper(${drawings.ref}) = upper(${drawingRef.trim()})`,
        isNotNull(drawingRevisions.sheetRevision),
        issuedSheet,
        or(
          isNull(drawingRevisions.sourceSubmittalRevisionId),
          ne(drawingRevisions.sourceSubmittalRevisionId, ownRevisionId),
        ),
      ),
    )
    .orderBy(desc(drawingRevisions.createdAt))
    .limit(1);
  return row?.marking ?? null;
}

/** What the sheet of the latest earlier revision sent said its marking was. */
export async function previousMarking(
  tx: TenantTransaction,
  submittalId: string,
  revisionNo: number,
): Promise<string | null> {
  const [row] = await tx
    .select({ marking: submittalPrecheckResults.foundValue })
    .from(submittalPrecheckResults)
    .innerJoin(
      submittalRevisions,
      eq(submittalRevisions.id, submittalPrecheckResults.submittalRevisionId),
    )
    .where(
      and(
        eq(submittalRevisions.submittalId, submittalId),
        lt(submittalRevisions.revisionNo, revisionNo),
        // A refused submit of a draft stores what it read; the draft may since be dropped.
        notInArray(submittalRevisions.state, ['draft', 'discarded']),
        eq(submittalPrecheckResults.checkKey, 'revision_scheme' satisfies PrecheckKey),
        eq(submittalPrecheckResults.runKind, 'submit'),
        isNotNull(submittalPrecheckResults.foundValue),
      ),
    )
    .orderBy(desc(submittalRevisions.revisionNo), desc(submittalPrecheckResults.runAt))
    .limit(1);
  return row?.marking ?? null;
}

export async function revisionIdOf(
  tx: TenantTransaction,
  submittalId: string,
  revisionNo: number,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: submittalRevisions.id })
    .from(submittalRevisions)
    .where(
      and(
        eq(submittalRevisions.submittalId, submittalId),
        eq(submittalRevisions.revisionNo, revisionNo),
      ),
    );
  return row?.id ?? null;
}

/** The codes a file name is compared with. */
export async function codesOf(
  tx: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<{ project: string | null; organisation: string | null }> {
  const [project] = await tx
    .select({ code: projects.code })
    .from(projects)
    .where(eq(projects.id, projectId));
  const [party] = await tx
    .select({ code: participants.shortCode })
    .from(participants)
    .where(
      and(eq(participants.projectId, projectId), eq(participants.organisationId, organisationId)),
    )
    .limit(1);
  return {
    project: project?.code ?? null, // The column is empty, not null, for a party without a short code.
    organisation: party === undefined || party.code === '' ? null : party.code,
  };
}

/** Locks the draft against a send or a change until the transaction ends. */
export async function isStillTheDraft(
  tx: TenantTransaction,
  revisionId: string,
  rowVersion: number,
): Promise<boolean> {
  const [held] = await tx
    .select({ rowVersion: submittalRevisions.rowVersion, state: submittalRevisions.state })
    .from(submittalRevisions)
    .where(eq(submittalRevisions.id, revisionId))
    .for('share');
  return held?.state === 'draft' && held.rowVersion === rowVersion;
}

export async function record(tx: TenantTransaction, rows: readonly NewResult[]): Promise<void> {
  if (rows.length > 0) await tx.insert(submittalPrecheckResults).values([...rows]);
}

/** The stored rows that may still be shown: of a submit, or of these files and checks. */
export type RunFilter =
  | { readonly runKind: 'submit' }
  | { readonly attachmentIds: readonly string[]; readonly checkKeys: readonly PrecheckKey[] };

/**
 * The rows of the last run among those the filter lets through. A sent revision takes no further
 * run, so its last is that of its submit.
 */
export async function lastRun(
  tx: TenantTransaction,
  revisionId: string,
  filter: RunFilter,
): Promise<readonly (StoredResult & { filename: string })[]> {
  const shown = and(
    eq(submittalPrecheckResults.submittalRevisionId, revisionId),
    ...('runKind' in filter
      ? [eq(submittalPrecheckResults.runKind, filter.runKind)]
      : [
          inArray(submittalPrecheckResults.attachmentId, [...filter.attachmentIds]),
          inArray(submittalPrecheckResults.checkKey, [...filter.checkKeys]),
        ]),
  );
  const [last] = await tx
    .select({ runId: submittalPrecheckResults.runId })
    .from(submittalPrecheckResults)
    .where(shown)
    .orderBy(desc(submittalPrecheckResults.runAt))
    .limit(1);
  if (last === undefined) return [];
  const rows = await tx
    .select({ result: submittalPrecheckResults, filename: grtAttachments.originalFilename })
    .from(submittalPrecheckResults)
    .innerJoin(grtAttachments, eq(grtAttachments.id, submittalPrecheckResults.attachmentId))
    .where(and(shown, eq(submittalPrecheckResults.runId, last.runId)))
    .orderBy(grtAttachments.originalFilename, submittalPrecheckResults.checkKey);
  return rows.map(({ result, filename }) => ({ ...result, filename }));
}
