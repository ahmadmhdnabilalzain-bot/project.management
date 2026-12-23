import {
  DRAWING_NOTE_LIMITS,
  type DrawingNoteLayer,
  type DrawingNotesResponse,
  type MarkupDocument,
  shareDrawingNoteRoute,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  PreconditionRequiredError,
  StaleVersionError,
} from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import {
  fingerprintRequest,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { findRecordFiles } from '../../attachments/record-files.js';
import { colourOf } from '../markup/domain/colour.js';
import { notFound } from '../register/drawing.errors.js';
import * as register from '../register/drawing.repository.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import {
  noDrawingFile,
  nothingToShare,
  notPublished,
  tooManyShared,
} from './drawing-notes.errors.js';
import type { DrawingNotesRepository, StoredNote } from './drawing-notes.repository.js';

/** The revision a route names, and who asks. */
export interface NotesRequest {
  readonly caller: { readonly tenantId: string; readonly userId: string; readonly orgId: string };
  readonly scope: RequestScope;
  readonly projectId: string;
  readonly drawingId: string;
  readonly revisionId: string;
}

export interface DrawingNotesDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: DrawingNotesRepository;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

type Found = NonNullable<Awaited<ReturnType<DrawingNotesRepository['revision']>>>;

/** The file the notes of a revision lie on: its own, when it is a PDF. */
interface Canvas {
  readonly id: string;
  readonly sha256: string;
}

const toLayer = (note: StoredNote, userId: string): DrawingNoteLayer => ({
  layerId: note.layerId,
  state: note.state,
  mine: note.authorUserId === userId,
  organisationId: note.organisationId,
  organisationName: note.organisationName,
  colour: colourOf(note.authorUserId),
  rowVersion: note.rowVersion,
  savedAt: note.savedAt.toISOString(),
  document: note.document,
});

/** Notes and marks on an issued drawing (docs/design/markup-and-stamps.md §2b). */
export class DrawingNotesService {
  constructor(private readonly dependencies: DrawingNotesDependencies) {}

  /** `mayNote` is asked for the drawing, so that the screen offers the tools only to who has them. */
  async list(
    request: NotesRequest,
    mayNote: (tx: TenantTransaction, found: Found) => Promise<boolean>,
  ): Promise<DrawingNotesResponse> {
    const { userId } = request.caller;
    return this.inScope(request, async (tx) => {
      const found = await this.held(tx, request);
      const canvas = await this.canvasOf(tx, found);
      const notes = await this.dependencies.repository.notes(tx, request.revisionId);
      const own = notes.find((note) => note.state === 'draft' && note.authorUserId === userId);
      return {
        revisionId: request.revisionId,
        canvasFileId: canvas?.id ?? null,
        editable:
          found.revision.container === 'published' && canvas !== null && (await mayNote(tx, found)),
        myDraftLayerId: own?.layerId ?? null,
        data: notes.map((note) => toLayer(note, userId)),
      };
    });
  }

  async save(
    request: NotesRequest,
    expectedRowVersion: number | undefined,
    document: MarkupDocument,
  ): Promise<DrawingNoteLayer> {
    const { caller, projectId, revisionId } = request;
    const { repository, moneyGuard, clock } = this.dependencies;
    return this.inScope(request, async (tx) => {
      const canvas = await this.writableCanvas(tx, request);
      moneyGuard.checkAll(
        Object.fromEntries(
          document.annotations.map((annotation, index) => [
            `annotations.${String(index)}.text`,
            'text' in annotation ? annotation.text : undefined,
          ]),
        ),
      );
      const draft = await repository.ownDraft(tx, revisionId, caller.userId);
      const now = clock.now();
      let id: string;
      if (draft === undefined) {
        // The caller read a layer that is gone: it was shared or deleted since.
        if (expectedRowVersion !== undefined) throw new StaleVersionError(expectedRowVersion, 0);
        id = randomUUID();
        const inserted = await repository.insertDraft(tx, {
          id,
          tenantId: caller.tenantId,
          projectId,
          drawingRevisionId: revisionId,
          ownerOrgId: caller.orgId,
          authorUserId: caller.userId,
          attachmentId: canvas.id,
          fileSha256: canvas.sha256,
          document,
          updatedAt: now,
        });
        if (!inserted) throw new PreconditionRequiredError();
      } else {
        if (expectedRowVersion === undefined) throw new PreconditionRequiredError();
        if (expectedRowVersion !== draft.rowVersion) {
          throw new StaleVersionError(expectedRowVersion, draft.rowVersion);
        }
        id = draft.id;
        await repository.updateDraft(tx, id, { document, updatedAt: now });
      }
      await this.record(tx, request, 'drawing_note.save', {
        layerId: id,
        annotations: document.annotations.length,
      });
      return this.layer(tx, request, id);
    });
  }

  /** Any layer of the company, also on a superseded revision. A shared copy is not found here. */
  async remove(
    request: NotesRequest,
    layerId: string,
    expectedRowVersion: number,
  ): Promise<{ layerId: string }> {
    const { repository } = this.dependencies;
    return this.inScope(request, async (tx) => {
      await this.held(tx, request);
      const draft = await repository.draftById(tx, request.revisionId, layerId);
      if (draft === undefined) throw notFound();
      if (draft.rowVersion !== expectedRowVersion) {
        throw new StaleVersionError(expectedRowVersion, draft.rowVersion);
      }
      await repository.deleteDraft(tx, layerId);
      await this.record(tx, request, 'drawing_note.delete', {
        layerId,
        authorUserId: draft.authorUserId,
      });
      return { layerId };
    });
  }

  async share(request: NotesRequest, key: string, expectedRowVersion: number) {
    const { caller, scope, projectId, drawingId, revisionId } = request;
    return this.dependencies.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: shareDrawingNoteRoute.path,
          pathParams: { projectId, drawingId, revisionId },
          body: { rowVersion: expectedRowVersion },
        }),
      },
      async (tx) => ({
        status: 201,
        headers: { 'content-type': 'application/json' },
        body: await this.shareIn(tx, request, expectedRowVersion),
      }),
      // A key outlives no permission: a replay shows the copy only to who may still read it.
      async (tx) => {
        await this.held(tx, request);
      },
    );
  }

  private async shareIn(
    tx: TenantTransaction,
    request: NotesRequest,
    expectedRowVersion: number,
  ): Promise<DrawingNoteLayer> {
    const { caller, projectId, revisionId } = request;
    const { repository, clock } = this.dependencies;
    const canvas = await this.writableCanvas(tx, request);
    const draft = await repository.ownDraft(tx, revisionId, caller.userId);
    if (draft === undefined) throw new StaleVersionError(expectedRowVersion, 0);
    if (draft.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, draft.rowVersion);
    }
    const { annotations } = draft.document as MarkupDocument;
    if (annotations.length === 0) throw nothingToShare();
    const shared = await repository.countShared(tx, revisionId, caller.userId);
    if (shared >= DRAWING_NOTE_LIMITS.sharedPerRevisionAndAuthor) throw tooManyShared();
    const id = randomUUID();
    await repository.insertShared(tx, {
      id,
      tenantId: caller.tenantId,
      projectId,
      drawingRevisionId: revisionId,
      authorOrgId: caller.orgId,
      authorUserId: caller.userId,
      attachmentId: canvas.id,
      fileSha256: canvas.sha256,
      document: draft.document,
      sharedAt: clock.now(),
    });
    await repository.deleteDraft(tx, draft.id);
    await this.record(tx, request, 'drawing_note.share', {
      layerId: id,
      annotations: annotations.length,
    });
    return this.layer(tx, request, id);
  }

  /** A revision the caller's company takes part in and holds. */
  private async held(tx: TenantTransaction, request: NotesRequest): Promise<Found> {
    const { caller, projectId, drawingId, revisionId } = request;
    if (!(await register.takesPart(tx, projectId, caller.orgId))) throw notFound();
    const found = await this.dependencies.repository.revision(tx, drawingId, revisionId);
    if (found === undefined) throw notFound();
    return found;
  }

  private async canvasOf(tx: TenantTransaction, { revision }: Found): Promise<Canvas | null> {
    const { attachmentId, fileSha256 } = revision;
    if (attachmentId === null || fileSha256 === null) return null;
    const files = await findRecordFiles(tx, DRAWING_REVISION_RECORD_TYPE, revision.id);
    const file = files.find((candidate) => candidate.id === attachmentId);
    return file?.contentType === 'application/pdf'
      ? { id: attachmentId, sha256: fileSha256 }
      : null;
  }

  private async writableCanvas(tx: TenantTransaction, request: NotesRequest): Promise<Canvas> {
    const found = await this.held(tx, request);
    if (found.revision.container !== 'published') throw notPublished();
    const canvas = await this.canvasOf(tx, found);
    if (canvas === null) throw noDrawingFile();
    return canvas;
  }

  private async layer(
    tx: TenantTransaction,
    request: NotesRequest,
    layerId: string,
  ): Promise<DrawingNoteLayer> {
    const notes = await this.dependencies.repository.notes(tx, request.revisionId);
    const note = notes.find((candidate) => candidate.layerId === layerId);
    if (note === undefined) throw new Error('The layer just written cannot be read back.');
    return toLayer(note, request.caller.userId);
  }

  /** Ids and counts only: the words of a private layer stay with its company. */
  private async record(
    tx: TenantTransaction,
    { caller, revisionId }: NotesRequest,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: DRAWING_REVISION_RECORD_TYPE,
      recordId: revisionId,
      after,
    });
  }

  private inScope<T>(
    { scope }: NotesRequest,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.dependencies.database.withScope(scope, work);
  }
}
