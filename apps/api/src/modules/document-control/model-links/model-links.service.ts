import { randomUUID } from 'node:crypto';
import type {
  CreateModelLink,
  ListModelLinksQuery,
  ModelLink,
  ModelLinkPage,
  ModuleSwitches,
} from '@pm/contracts';
import { z } from 'zod';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { hasModelOfRecord } from '../../../platform/documents/jobs/request-model-conversion.js';
import type { CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { PinnedRecord, PinSources, PinViewer } from '../../../platform/pins/pin-sources.js';
import { pinRights } from '../pins/pins.access.js';
import * as drawings from '../register/drawing.repository.js';
import { notFound } from '../register/drawing.errors.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import { alreadyLinked, mayNotLink, recordUnknown } from './model-links.errors.js';
import * as repository from './model-links.repository.js';
import type { ModelLinkRow } from './model-links.repository.js';

const LINK_CURSOR: CursorList<{ after: string }> = {
  name: 'document-control.model-links',
  sort: 'linkId',
  position: z.strictObject({ after: z.uuid() }),
};

export interface ModelLinkServiceDependencies {
  readonly sources: PinSources;
  readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly cursors: CursorSigner;
}

const view = (row: ModelLinkRow, record: PinnedRecord, mayChange: boolean): ModelLink => ({
  id: row.id,
  elementId: row.elementId,
  revisionId: row.revisionId,
  record: { type: row.subjectType, id: row.subjectId, ...record },
  mayChange,
  rowVersion: row.rowVersion,
});

/**
 * Element links of a model. Every method runs inside the caller's `withScope` transaction. A link
 * has two ends and is told only to who may see both: the revision with its model, and the record,
 * asked of the module that owns it through the same registry as the pins on drawings. A link whose
 * record the caller may not read is treated in every way as one that does not exist.
 */
export class ModelLinkService {
  constructor(private readonly deps: ModelLinkServiceDependencies) {}

  async list(
    tx: TenantTransaction,
    viewer: PinViewer,
    drawingId: string,
    revisionId: string,
    query: ListModelLinksQuery,
  ): Promise<ModelLinkPage> {
    const revision = await this.modelRevision(tx, drawingId, revisionId);
    const scope = {
      tenantId: viewer.principal.tenantId,
      filters: {
        projectId: viewer.projectId,
        revisionId,
        ...(query.elementId === undefined ? {} : { elementId: query.elementId }),
      },
    };
    const after =
      query.cursor === undefined
        ? undefined
        : this.deps.cursors.decode(LINK_CURSOR, scope, query.cursor).after;
    const rows = await repository.upTo(tx, drawingId, revision.seq, {
      elementId: query.elementId,
      after,
    });
    // Cut after the filter, and positioned on a link that was shown: hidden ones leave no trace.
    const shown = await this.readable(tx, viewer, rows);
    const items = shown.slice(0, query.limit);
    const last = items.at(-1);
    const rights = await pinRights(tx, viewer, drawingId);
    const data: ModelLink[] = [];
    for (const { row, record } of items) {
      const mayChange =
        rights.mayChange &&
        row.ownerOrgId === viewer.principal.orgId &&
        (await this.mayLink(tx, viewer, row.subjectType, row.subjectId));
      data.push(view(row, record, mayChange));
    }
    return {
      data,
      page: {
        limit: query.limit,
        nextCursor:
          shown.length > query.limit && last !== undefined
            ? this.deps.cursors.encode(LINK_CURSOR, scope, { after: last.row.id })
            : null,
      },
      mayAdd: rights.mayAdd,
    };
  }

  async create(
    tx: TenantTransaction,
    caller: PinViewer,
    drawingId: string,
    revisionId: string,
    body: CreateModelLink,
  ): Promise<ModelLink> {
    const revision = await this.modelRevision(tx, drawingId, revisionId);
    const { recordType, recordId, elementId } = body;
    const record = await this.record(tx, caller, recordType, recordId);
    if (record === undefined) throw recordUnknown();
    if (!(await this.mayLink(tx, caller, recordType, recordId))) throw mayNotLink();
    const { tenantId, userId, orgId } = caller.principal;
    const row = await repository
      .insert(tx, {
        id: randomUUID(),
        tenantId,
        projectId: caller.projectId,
        drawingId,
        revisionId,
        revisionSeq: revision.seq,
        elementId,
        subjectType: recordType,
        subjectId: recordId,
        ownerOrgId: orgId,
        createdBy: userId,
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error, 'model_element_links_live_uq')
          ? alreadyLinked(error)
          : error;
      });
    await this.note(tx, caller, 'model_link.created', row.id, drawingId);
    const { mayChange } = await pinRights(tx, caller, drawingId);
    return view(row, record, mayChange);
  }

  async remove(
    tx: TenantTransaction,
    caller: PinViewer,
    drawingId: string,
    linkId: string,
    expectedRowVersion: number,
  ): Promise<void> {
    const row = await repository.lock(tx, drawingId, linkId);
    if (row === undefined) throw notFound();
    // One whose record the caller may not read answers like one that does not exist.
    if ((await this.record(tx, caller, row.subjectType, row.subjectId)) === undefined) {
      throw notFound();
    }
    if (
      row.ownerOrgId !== caller.principal.orgId ||
      !(await this.mayLink(tx, caller, row.subjectType, row.subjectId))
    ) {
      throw mayNotLink();
    }
    assertRowVersionMatches(expectedRowVersion, row.rowVersion);
    await repository.markRemoved(tx, row, caller.principal.userId);
    await this.note(tx, caller, 'model_link.removed', linkId, drawingId);
  }

  /** The revision, as far as the caller holds it and its model; else it is as good as absent. */
  private async modelRevision(tx: TenantTransaction, drawingId: string, revisionId: string) {
    const revisions = await drawings.listRevisions(tx, drawingId);
    const revision = revisions.find((row) => row.id === revisionId);
    if (
      revision === undefined ||
      !(await hasModelOfRecord(tx, DRAWING_REVISION_RECORD_TYPE, revisionId))
    ) {
      throw notFound();
    }
    return revision;
  }

  private source(recordType: string) {
    if (!this.deps.switches.isRecordTypeEnabled(recordType)) return undefined;
    return this.deps.sources.get(recordType);
  }

  private async record(tx: TenantTransaction, viewer: PinViewer, type: string, id: string) {
    return (await this.source(type)?.read(tx, viewer, [id]))?.get(id);
  }

  private async mayLink(tx: TenantTransaction, viewer: PinViewer, type: string, id: string) {
    return (await this.source(type)?.mayPin(tx, viewer, id)) ?? false;
  }

  /** Those of `rows` whose record the caller may read, asked once for each type. */
  private async readable(
    tx: TenantTransaction,
    viewer: PinViewer,
    rows: readonly ModelLinkRow[],
  ): Promise<{ row: ModelLinkRow; record: PinnedRecord }[]> {
    const records = new Map<string, ReadonlyMap<string, PinnedRecord>>();
    for (const type of new Set(rows.map((row) => row.subjectType))) {
      const ids = rows.filter((row) => row.subjectType === type).map((row) => row.subjectId);
      const found = await this.source(type)?.read(tx, viewer, [...new Set(ids)]);
      if (found !== undefined) records.set(type, found);
    }
    return rows.flatMap((row) => {
      const record = records.get(row.subjectType)?.get(row.subjectId);
      return record === undefined ? [] : [{ row, record }];
    });
  }

  private note(
    tx: TenantTransaction,
    caller: PinViewer,
    action: string,
    linkId: string,
    drawingId: string,
  ) {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: 'model_link',
      recordId: linkId,
      after: { projectId: caller.projectId, drawingId },
    });
  }
}
