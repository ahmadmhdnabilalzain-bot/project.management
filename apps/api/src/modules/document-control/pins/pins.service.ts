import { randomUUID } from 'node:crypto';
import type {
  CreatePin,
  ListRecordPinsQuery,
  ListSheetPinsQuery,
  ModuleSwitches,
  Pin,
  PinPage,
  PlacePin,
} from '@pm/contracts';
import { z } from 'zod';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { PinnedRecord, PinSources, PinViewer } from '../../../platform/pins/pin-sources.js';
import * as drawings from '../register/drawing.repository.js';
import { notFound } from '../register/drawing.errors.js';
import {
  alreadyPinned,
  mayNotPin,
  notCurrentRevision,
  pageUnknown,
  recordUnknown,
} from './pins.errors.js';
import * as repository from './pins.repository.js';
import type { PlacedPin } from './pins.repository.js';
import type { SheetSizes } from './sheet-sizes.js';

const PIN_CURSOR: CursorList<{ after: string }> = {
  name: 'document-control.pins',
  sort: 'pinId',
  position: z.strictObject({ after: z.string().max(80) }),
};

export interface PinCaller extends PinViewer {
  /** Holds `drawing_pin:edit` somewhere; what it may change is still its own company's. */
  readonly mayEdit: boolean;
}

export interface PinServiceDependencies {
  readonly sources: PinSources;
  readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  readonly sizes: SheetSizes;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly cursors: CursorSigner;
}

/** A pin with the record the caller may read. */
interface Shown extends PlacedPin {
  readonly record: PinnedRecord;
}

/**
 * Pins on drawings (design `drawing-pins.md`). Every method runs inside the caller's `withScope`
 * transaction, bound to its company. A pin whose record the caller may not read is treated in
 * every way as a pin that does not exist.
 */
export class PinService {
  constructor(private readonly deps: PinServiceDependencies) {}

  async onSheet(
    tx: TenantTransaction,
    caller: PinCaller,
    drawingId: string,
    revisionId: string,
    query: ListSheetPinsQuery,
  ): Promise<PinPage> {
    await this.heldRevision(tx, drawingId, revisionId);
    const rows = await repository.onRevision(tx, revisionId);
    const includeClosed = query.includeClosed === 'true';
    const shown = (await this.readable(tx, caller, rows)).filter(
      ({ record }) => includeClosed || !record.closed,
    );
    return this.page(tx, caller, shown, query, { revisionId, includeClosed: query.includeClosed });
  }

  async ofRecord(
    tx: TenantTransaction,
    caller: PinCaller,
    query: ListRecordPinsQuery,
  ): Promise<PinPage> {
    const { recordType, recordId } = query;
    const rows = await repository.ofSubject(tx, caller.projectId, recordType, recordId);
    const shown = await this.readable(tx, caller, rows);
    return this.page(tx, caller, shown, query, { recordType, recordId });
  }

  async create(
    tx: TenantTransaction,
    caller: PinCaller,
    drawingId: string,
    body: CreatePin,
  ): Promise<Pin> {
    await this.current(tx, drawingId, body.revisionId, body.page);
    const record = await this.record(tx, caller, body.recordType, body.recordId);
    if (record === undefined) throw recordUnknown();
    await this.assertMayPin(tx, caller, body.recordType, body.recordId);
    const { tenantId, userId, orgId } = caller.principal;
    const { projectId } = caller;
    const pin = await repository
      .insertPin(tx, {
        id: randomUUID(),
        tenantId,
        projectId,
        drawingId,
        subjectType: body.recordType,
        subjectId: body.recordId,
        ownerOrgId: orgId,
        createdBy: userId,
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error, 'drawing_pins_live_uq') ? alreadyPinned(error) : error;
      });
    const placement = await repository.place(tx, {
      tenantId,
      projectId,
      pinId: pin.id,
      revisionId: body.revisionId,
      pageNo: body.page,
      x: body.x,
      y: body.y,
      status: 'placed',
      placedBy: userId,
    });
    await this.note(tx, caller, 'drawing_pin.placed', pin.id, { drawingId });
    return this.view(caller, { pin, placement, record }, true);
  }

  /** Moves a pin on the current revision, or confirms a place that waited for a person. */
  async place(
    tx: TenantTransaction,
    caller: PinCaller,
    drawingId: string,
    pinId: string,
    body: PlacePin,
    expectedRowVersion: number,
  ): Promise<Pin> {
    await this.current(tx, drawingId, body.revisionId, body.page);
    const { pin, record, placements } = await this.own(tx, caller, drawingId, pinId);
    assertRowVersionMatches(expectedRowVersion, pin.rowVersion);
    const here = placements.find((row) => row.revisionId === body.revisionId);
    // Also when the measuring job carried it while the person was looking.
    const confirmed =
      here !== undefined &&
      here.status !== 'placed' &&
      here.pageNo === body.page &&
      Math.abs(here.x - body.x) < 1e-6 &&
      Math.abs(here.y - body.y) < 1e-6;
    const { tenantId, userId } = caller.principal;
    const placement = await repository.place(tx, {
      tenantId,
      projectId: caller.projectId,
      pinId,
      revisionId: body.revisionId,
      pageNo: body.page,
      x: body.x,
      y: body.y,
      status: confirmed ? 'carried' : 'placed',
      placedBy: userId,
    });
    const changed = await repository.touchPin(tx, pin);
    await this.note(tx, caller, 'drawing_pin.moved', pinId, { drawingId });
    return this.view(caller, { pin: changed, placement, record }, true);
  }

  async remove(
    tx: TenantTransaction,
    caller: PinCaller,
    drawingId: string,
    pinId: string,
    expectedRowVersion: number,
  ): Promise<void> {
    const { pin } = await this.own(tx, caller, drawingId, pinId);
    assertRowVersionMatches(expectedRowVersion, pin.rowVersion);
    await repository.touchPin(tx, pin, {
      removedAt: new Date(),
      removedBy: caller.principal.userId,
    });
    await this.note(tx, caller, 'drawing_pin.removed', pinId, { drawingId });
  }

  /** The revision, as far as the caller holds it; else the drawing is as good as absent. */
  private async heldRevision(tx: TenantTransaction, drawingId: string, revisionId: string) {
    const revisions = await drawings.listRevisions(tx, drawingId);
    const revision = revisions.find((row) => row.id === revisionId);
    if (revision === undefined) throw notFound();
    return revision;
  }

  private async current(
    tx: TenantTransaction,
    drawingId: string,
    revisionId: string,
    page: number,
  ): Promise<void> {
    // Shared, so that a publish (which locks the row) and a pin cannot pass each other.
    await drawings.holdDrawing(tx, drawingId);
    await this.heldRevision(tx, drawingId, revisionId);
    const found = await drawings.findDrawing(tx, drawingId);
    if (found?.drawing.currentPublishedRevisionId !== revisionId) throw notCurrentRevision();
    const sheets = await this.deps.sizes.of(tx, revisionId);
    if (sheets.size > 0 && !sheets.has(page)) throw pageUnknown();
  }

  /** A pin the caller may change. One it may not read answers like one that does not exist. */
  private async own(tx: TenantTransaction, caller: PinCaller, drawingId: string, pinId: string) {
    const pin = await repository.lockPin(tx, drawingId, pinId);
    if (pin === undefined) throw notFound();
    const placements = await repository.placementsOf(tx, pinId);
    const record = await this.record(tx, caller, pin.subjectType, pin.subjectId);
    // No placement shown means no revision of it is held.
    if (record === undefined || placements.length === 0) throw notFound();
    if (pin.ownerOrgId !== caller.principal.orgId) throw mayNotPin();
    await this.assertMayPin(tx, caller, pin.subjectType, pin.subjectId);
    return { pin, record, placements };
  }

  private source(recordType: string) {
    if (!this.deps.switches.isRecordTypeEnabled(recordType)) return undefined;
    return this.deps.sources.get(recordType);
  }

  private async record(
    tx: TenantTransaction,
    viewer: PinViewer,
    recordType: string,
    id: string,
  ): Promise<PinnedRecord | undefined> {
    return (await this.source(recordType)?.read(tx, viewer, [id]))?.get(id);
  }

  private async assertMayPin(
    tx: TenantTransaction,
    caller: PinCaller,
    recordType: string,
    id: string,
  ): Promise<void> {
    if (!(await this.source(recordType)?.mayPin(tx, caller, id))) throw mayNotPin();
  }

  /** Those of `rows` whose record the caller may read, asked once for each type. */
  private async readable(
    tx: TenantTransaction,
    caller: PinCaller,
    rows: readonly PlacedPin[],
  ): Promise<Shown[]> {
    const records = new Map<string, ReadonlyMap<string, PinnedRecord>>();
    for (const type of new Set(rows.map(({ pin }) => pin.subjectType))) {
      const ids = rows
        .filter(({ pin }) => pin.subjectType === type)
        .map(({ pin }) => pin.subjectId);
      const found = await this.source(type)?.read(tx, caller, [...new Set(ids)]);
      if (found !== undefined) records.set(type, found);
    }
    return rows.flatMap((row) => {
      const record = records.get(row.pin.subjectType)?.get(row.pin.subjectId);
      return record === undefined ? [] : [{ ...row, record }];
    });
  }

  /** Cut after the filter, and positioned on a pin that was shown: hidden ones leave no trace. */
  private async page(
    tx: TenantTransaction,
    caller: PinCaller,
    shown: readonly Shown[],
    query: { readonly cursor?: string | undefined; readonly limit: number },
    filters: Record<string, string>,
  ): Promise<PinPage> {
    const scope = {
      tenantId: caller.principal.tenantId,
      filters: { projectId: caller.projectId, ...filters },
    };
    const keyOf = ({ pin, placement }: PlacedPin) => `${pin.id}/${placement.revisionId}`;
    const after =
      query.cursor === undefined
        ? undefined
        : this.deps.cursors.decode(PIN_CURSOR, scope, query.cursor).after;
    const sorted = [...shown].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    const rest = after === undefined ? sorted : sorted.filter((row) => keyOf(row) > after);
    const items = rest.slice(0, query.limit);
    const last = items.at(-1);
    const data: Pin[] = [];
    for (const row of items) {
      const { subjectType, subjectId, ownerOrgId } = row.pin;
      const mayChange =
        caller.mayEdit &&
        ownerOrgId === caller.principal.orgId &&
        ((await this.source(subjectType)?.mayPin(tx, caller, subjectId)) ?? false);
      data.push(this.view(caller, row, mayChange));
    }
    return {
      data,
      page: {
        limit: query.limit,
        nextCursor:
          rest.length > query.limit && last !== undefined
            ? this.deps.cursors.encode(PIN_CURSOR, scope, { after: keyOf(last) })
            : null,
      },
    };
  }

  private view(caller: PinCaller, { pin, placement, record }: Shown, mayChange: boolean): Pin {
    return {
      id: pin.id,
      drawingId: pin.drawingId,
      revisionId: placement.revisionId,
      page: placement.pageNo,
      x: placement.x,
      y: placement.y,
      status: placement.status,
      record: { type: pin.subjectType, id: pin.subjectId, ...record },
      mayChange: mayChange && caller.mayEdit,
      rowVersion: pin.rowVersion,
    };
  }

  private note(
    tx: TenantTransaction,
    caller: PinCaller,
    action: string,
    pinId: string,
    after: Record<string, string>,
  ) {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: 'pin',
      recordId: pinId,
      after: { projectId: caller.projectId, ...after },
    });
  }
}
