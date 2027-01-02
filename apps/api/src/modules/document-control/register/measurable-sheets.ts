/**
 * What another module may ask of a drawing it measures on: never the file, only which pages a held
 * revision has, and whether a newer revision has been published. Row security decides what the
 * caller's company holds; a person needs to open drawings as on the register itself.
 */
import { decide, type DecideOptions, type Principal } from '@pm/policy';
import { eq, inArray } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { recordedSheets, type SheetSize } from '../pins/sheet-sizes.js';
import { registerContext } from './drawing.resource.js';
import { selectRevisionWithDrawing } from './drawing.repository.js';
import { drawingRevisions, drawings } from './drawings.schema.js';

export function mayOpenDrawings(
  principal: Principal,
  projectId: string,
  options: DecideOptions,
): boolean {
  const resource = registerContext(principal, projectId);
  return decide({ principal, permission: 'drawing:view', resource, options }).effect === 'allow';
}

export interface DrawingRevisionRef {
  readonly drawingId: string;
  readonly revisionId: string;
  readonly number: string;
  readonly revisionCode: string;
  /** Another revision of the drawing has been published since this one. */
  readonly isSuperseded: boolean;
}

export interface MeasurableRevision extends DrawingRevisionRef {
  readonly fileSha256: string;
  /** By page number, from 1. Empty until the file has been measured. */
  readonly sheets: ReadonlyMap<number, SheetSize>;
}

const refOf = ({
  revision,
  drawing,
}: {
  revision: typeof drawingRevisions.$inferSelect;
  drawing: typeof drawings.$inferSelect;
}): DrawingRevisionRef => ({
  drawingId: drawing.id,
  revisionId: revision.id,
  number: drawing.ref,
  revisionCode: revision.code,
  isSuperseded:
    drawing.currentPublishedRevisionId !== null &&
    drawing.currentPublishedRevisionId !== revision.id,
});

/** Undefined when the caller's company holds no such revision of the drawing, or it has no file. */
export async function findMeasurableRevision(
  tx: TenantTransaction,
  drawingId: string,
  revisionId: string,
): Promise<MeasurableRevision | undefined> {
  const [found] = await selectRevisionWithDrawing(tx, revisionId);
  if (found?.drawing.id !== drawingId || found.revision.fileSha256 === null) return undefined;
  return {
    ...refOf(found),
    fileSha256: found.revision.fileSha256,
    sheets: await recordedSheets.of(tx, revisionId),
  };
}

/** Those of the revisions the caller's company still holds. */
export async function findRevisionRefs(
  tx: TenantTransaction,
  revisionIds: readonly string[],
): Promise<readonly DrawingRevisionRef[]> {
  if (revisionIds.length === 0) return [];
  const rows = await selectRevisions(tx, revisionIds);
  return rows.map(refOf);
}

function selectRevisions(tx: TenantTransaction, revisionIds: readonly string[]) {
  return tx
    .select({ revision: drawingRevisions, drawing: drawings })
    .from(drawingRevisions)
    .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
    .where(inArray(drawingRevisions.id, [...revisionIds]));
}
