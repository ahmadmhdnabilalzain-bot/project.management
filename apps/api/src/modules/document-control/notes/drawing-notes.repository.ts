import type { MarkupDocument } from '@pm/contracts';
import { and, asc, count, eq } from 'drizzle-orm';
import { organisations } from '../../../platform/database/schema/organisations.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { drawingRevisions, drawings } from '../register/drawings.schema.js';
import { drawingNoteDrafts, drawingNotes } from './drawing-notes.schema.js';

export type DraftNoteRow = typeof drawingNoteDrafts.$inferSelect;
type DraftNoteInsert = typeof drawingNoteDrafts.$inferInsert;
type SharedNoteInsert = typeof drawingNotes.$inferInsert;

export interface StoredNote {
  readonly layerId: string;
  readonly state: 'draft' | 'sealed';
  readonly authorUserId: string;
  readonly organisationId: string;
  readonly organisationName: string;
  readonly organisationNameAr: string | null;
  readonly rowVersion: number | null;
  readonly savedAt: Date;
  readonly document: MarkupDocument;
}

const arabic = { organisationNameAr: organisations.legalNameAr };

/** Row security gives a revision to its holders only, and a private layer to its company only. */
export class DrawingNotesRepository {
  async revision(tx: TenantTransaction, drawingId: string, revisionId: string) {
    const [row] = await tx
      .select({ revision: drawingRevisions, drawing: drawings })
      .from(drawingRevisions)
      .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
      .where(and(eq(drawingRevisions.id, revisionId), eq(drawingRevisions.drawingId, drawingId)));
    return row;
  }

  /** The shared copies, oldest first, then the private layers of the caller's company. */
  async notes(tx: TenantTransaction, revisionId: string): Promise<StoredNote[]> {
    const shared = await tx
      .select({ note: drawingNotes, organisationName: organisations.legalNameEn, ...arabic })
      .from(drawingNotes)
      .innerJoin(organisations, eq(organisations.id, drawingNotes.authorOrgId))
      .where(eq(drawingNotes.drawingRevisionId, revisionId))
      .orderBy(asc(drawingNotes.sharedAt), asc(drawingNotes.id));
    const drafts = await tx
      .select({ note: drawingNoteDrafts, organisationName: organisations.legalNameEn, ...arabic })
      .from(drawingNoteDrafts)
      .innerJoin(organisations, eq(organisations.id, drawingNoteDrafts.ownerOrgId))
      .where(eq(drawingNoteDrafts.drawingRevisionId, revisionId))
      .orderBy(asc(drawingNoteDrafts.updatedAt), asc(drawingNoteDrafts.id));
    return [
      ...shared.map(({ note, organisationName, organisationNameAr }) => ({
        layerId: note.id,
        state: 'sealed' as const,
        authorUserId: note.authorUserId,
        organisationId: note.authorOrgId,
        organisationName,
        organisationNameAr,
        rowVersion: null,
        savedAt: note.sharedAt,
        document: note.document as MarkupDocument,
      })),
      ...drafts.map(({ note, organisationName, organisationNameAr }) => ({
        layerId: note.id,
        state: 'draft' as const,
        authorUserId: note.authorUserId,
        organisationId: note.ownerOrgId,
        organisationName,
        organisationNameAr,
        rowVersion: note.rowVersion,
        savedAt: note.updatedAt,
        document: note.document as MarkupDocument,
      })),
    ];
  }

  async ownDraft(
    tx: TenantTransaction,
    revisionId: string,
    userId: string,
  ): Promise<DraftNoteRow | undefined> {
    const [row] = await tx
      .select()
      .from(drawingNoteDrafts)
      .where(
        and(
          eq(drawingNoteDrafts.drawingRevisionId, revisionId),
          eq(drawingNoteDrafts.authorUserId, userId),
        ),
      )
      .for('update');
    return row;
  }

  async draftById(
    tx: TenantTransaction,
    revisionId: string,
    layerId: string,
  ): Promise<DraftNoteRow | undefined> {
    const [row] = await tx
      .select()
      .from(drawingNoteDrafts)
      .where(
        and(eq(drawingNoteDrafts.id, layerId), eq(drawingNoteDrafts.drawingRevisionId, revisionId)),
      )
      .for('update');
    return row;
  }

  /** False when the same person saved a first layer at the same moment. */
  async insertDraft(tx: TenantTransaction, row: DraftNoteInsert): Promise<boolean> {
    const inserted = await tx
      .insert(drawingNoteDrafts)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: drawingNoteDrafts.id });
    return inserted.length === 1;
  }

  async updateDraft(
    tx: TenantTransaction,
    id: string,
    changes: { document: MarkupDocument; updatedAt: Date },
  ): Promise<void> {
    await tx.update(drawingNoteDrafts).set(changes).where(eq(drawingNoteDrafts.id, id));
  }

  async deleteDraft(tx: TenantTransaction, id: string): Promise<void> {
    await tx.delete(drawingNoteDrafts).where(eq(drawingNoteDrafts.id, id));
  }

  async countShared(tx: TenantTransaction, revisionId: string, userId: string): Promise<number> {
    const [row] = await tx
      .select({ shared: count() })
      .from(drawingNotes)
      .where(
        and(eq(drawingNotes.drawingRevisionId, revisionId), eq(drawingNotes.authorUserId, userId)),
      );
    return row?.shared ?? 0;
  }

  async insertShared(tx: TenantTransaction, row: SharedNoteInsert): Promise<void> {
    await tx.insert(drawingNotes).values(row);
  }
}
