/**
 * Measuring on a drawing (design section 6). The drawing is reached through the document-control
 * port; the scale and the measurements are the caller's company's own, and every result is computed
 * here from the points.
 */
import { randomUUID } from 'node:crypto';
import {
  BOQ_MEASUREMENTS_MAX,
  type BoqMeasurement,
  type BoqScale,
  type BoqSheetMeasures,
  type CreateBoqMeasurement,
  type PutBoqScale,
  type UpdateBoqMeasurement,
} from '@pm/contracts';
import type { DecideOptions } from '@pm/policy';
import { eq } from 'drizzle-orm';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  findMeasurableRevision,
  mayOpenDrawings,
  type MeasurableRevision,
} from '../../document-control/index.js';
import type { BoqCaller } from '../boq.access.js';
import {
  boqForbidden,
  boqMeasurementNotFound,
  boqOffSheet,
  boqSheetFull,
  boqSheetNotFound,
} from '../boq.errors.js';
import type { BoqService } from '../boq.service.js';
import { boqMeasurement, drawingScale } from '../persistence/measure-schema.js';
import { mmPerPointFromRatio, mmPerPointFromTwoPoints, type Point } from './geometry.js';
import { linkedItems, linkTo } from './measure.links.js';
import * as repository from './measure.repository.js';
import {
  computed,
  type MeasureDependencies,
  type MeasureNote,
  noteMeasure,
  recomputed,
  refusing,
} from './measure.rules.js';
import { measurementView, scaleView } from './measure.views.js';

export interface SheetDependencies extends MeasureDependencies {
  readonly bills: Pick<BoqService, 'read'>;
  readonly policy: DecideOptions;
}

export interface SheetRef {
  readonly drawingId: string;
  readonly revisionId: string;
}

export class BoqMeasureService {
  constructor(private readonly deps: SheetDependencies) {}

  async sheet(
    tx: TenantTransaction,
    caller: BoqCaller,
    ref: SheetRef,
    pageNo: number,
  ): Promise<BoqSheetMeasures> {
    const drawing = await this.drawing(tx, caller, ref, 'boq:view');
    const key = this.key(drawing, pageNo);
    const scale = await repository.findScale(tx, key);
    const rows = await repository.measurementsOnSheet(tx, key);
    const items = await linkedItems(tx, this.deps.bills, caller, rows);
    return {
      page: pageNo,
      size: drawing.sheets.get(pageNo) ?? null,
      scale: scale === undefined ? null : scaleView(scale),
      measurements: rows.map((row) => measurementView(row, items(row))),
      isSuperseded: drawing.isSuperseded,
      mayMeasure: this.deps.access.may(caller, 'boq:edit'),
    };
  }

  /** Sets or corrects the scale of a page, and computes what was measured on it anew. */
  async putScale(
    tx: TenantTransaction,
    caller: BoqCaller,
    ref: SheetRef,
    body: PutBoqScale,
    expectedRowVersion: number | undefined,
  ): Promise<BoqScale> {
    const drawing = await this.drawing(tx, caller, ref, 'boq:edit');
    const key = this.key(drawing, body.page);
    if (body.method === 'points') this.assertOnSheet(drawing, body.page, body.points);
    const stored = await repository.findScale(tx, key, { lock: true });
    if (stored !== undefined && expectedRowVersion !== stored.rowVersion) {
      throw new StaleVersionError(expectedRowVersion ?? 0, stored.rowVersion);
    }
    const { tenantId, userId, orgId } = caller.principal;
    const values = refusing(() =>
      body.method === 'points'
        ? {
            method: body.method,
            points: body.points,
            distanceMm: body.distanceMm.toFixed(2),
            ratio: null,
            mmPerPoint: mmPerPointFromTwoPoints(...body.points, body.distanceMm).toFixed(8),
          }
        : {
            method: body.method,
            points: null,
            distanceMm: null,
            ratio: body.ratio.toFixed(2),
            mmPerPoint: mmPerPointFromRatio(body.ratio).toFixed(8),
          },
    );
    const change = { ...values, updatedBy: userId, updatedAt: new Date() };
    const [row] =
      stored === undefined
        ? await tx
            .insert(drawingScale)
            .values({
              id: randomUUID(),
              tenantId,
              projectId: caller.projectId,
              ownerOrgId: orgId,
              drawingId: drawing.drawingId,
              ...key,
              ...change,
            })
            .returning()
        : await tx
            .update(drawingScale)
            .set(change)
            .where(eq(drawingScale.id, stored.id))
            .returning();
    if (row === undefined) throw new Error('A scale was written and not returned.');
    await this.recompute(tx, key, Number(row.mmPerPoint));
    await this.note(tx, caller, { action: 'boq.scale_set', recordType: 'drawing_scale', row: row });
    return scaleView(row);
  }

  async create(
    tx: TenantTransaction,
    caller: BoqCaller,
    ref: SheetRef,
    body: CreateBoqMeasurement,
  ): Promise<BoqMeasurement> {
    const drawing = await this.drawing(tx, caller, ref, 'boq:edit');
    const key = this.key(drawing, body.page);
    this.assertOnSheet(drawing, body.page, body.points);
    // Held while the result is computed: a correction of the scale waits, and computes this one too.
    const scale = await repository.findScale(tx, key, { lock: true });
    if ((await repository.countOnSheet(tx, key)) >= BOQ_MEASUREMENTS_MAX) throw boqSheetFull();
    const measured = computed({
      kind: body.kind,
      points: body.points,
      mmPerPoint: scale === undefined ? undefined : Number(scale.mmPerPoint),
      multiplier: body.multiplier ?? undefined,
    });
    const link = await linkTo(tx, this.deps.bills, caller, body.link);
    const { tenantId, userId, orgId } = caller.principal;
    const [row] = await tx
      .insert(boqMeasurement)
      .values({
        id: randomUUID(),
        tenantId,
        projectId: caller.projectId,
        ownerOrgId: orgId,
        drawingId: drawing.drawingId,
        ...key,
        ...link,
        kind: body.kind,
        points: body.points,
        multiplier: body.multiplier?.toFixed(4) ?? null,
        isDeduction: body.isDeduction,
        label: body.label,
        ...measured,
        createdBy: userId,
      })
      .returning();
    if (row === undefined) throw new Error('A measurement was written and not returned.');
    await this.note(tx, caller, {
      action: 'boq.measured',
      recordType: 'boq_measurement',
      row: row,
    });
    return measurementView(row, (await linkedItems(tx, this.deps.bills, caller, [row]))(row));
  }

  async update(
    tx: TenantTransaction,
    caller: BoqCaller,
    ref: SheetRef,
    id: string,
    body: UpdateBoqMeasurement,
    expectedRowVersion: number,
  ): Promise<BoqMeasurement> {
    const drawing = await this.drawing(tx, caller, ref, 'boq:edit');
    const stored = await this.stored(tx, drawing, id, expectedRowVersion);
    const scale = await repository.findScale(
      tx,
      { revisionId: stored.revisionId, fileSha256: stored.fileSha256, pageNo: stored.pageNo },
      { lock: true },
    );
    const measured = recomputed(
      stored,
      scale === undefined ? undefined : Number(scale.mmPerPoint),
      body.multiplier,
    );
    const link = await linkTo(tx, this.deps.bills, caller, body.link, stored);
    const [row] = await tx
      .update(boqMeasurement)
      .set({
        ...link,
        label: body.label,
        multiplier: body.multiplier?.toFixed(4) ?? null,
        isDeduction: body.isDeduction,
        ...measured,
      })
      .where(eq(boqMeasurement.id, id))
      .returning();
    if (row === undefined) throw boqMeasurementNotFound();
    await this.note(tx, caller, {
      action: 'boq.measurement_changed',
      recordType: 'boq_measurement',
      row: row,
    });
    return measurementView(row, (await linkedItems(tx, this.deps.bills, caller, [row]))(row));
  }

  async remove(
    tx: TenantTransaction,
    caller: BoqCaller,
    ref: SheetRef,
    id: string,
    expectedRowVersion: number,
  ): Promise<void> {
    const drawing = await this.drawing(tx, caller, ref, 'boq:edit');
    const stored = await this.stored(tx, drawing, id, expectedRowVersion);
    await tx.delete(boqMeasurement).where(eq(boqMeasurement.id, id));
    await this.note(tx, caller, {
      action: 'boq.measurement_removed',
      recordType: 'boq_measurement',
      row: stored,
    });
  }

  /** The permission for bills, the permission for drawings, and a revision the company holds. */
  private async drawing(
    tx: TenantTransaction,
    caller: BoqCaller,
    ref: SheetRef,
    permission: 'boq:view' | 'boq:edit',
  ): Promise<MeasurableRevision> {
    await this.deps.access.require(tx, caller, permission);
    if (!mayOpenDrawings(caller.principal, caller.projectId, this.deps.policy)) {
      throw boqForbidden();
    }
    const found = await findMeasurableRevision(tx, ref.drawingId, ref.revisionId);
    if (found === undefined) throw boqSheetNotFound();
    return found;
  }

  private key(drawing: MeasurableRevision, pageNo: number): repository.SheetKey {
    return { revisionId: drawing.revisionId, fileSha256: drawing.fileSha256, pageNo };
  }

  private assertOnSheet(
    drawing: MeasurableRevision,
    pageNo: number,
    points: readonly Point[],
  ): void {
    const size = drawing.sheets.get(pageNo);
    if (size === undefined) throw boqOffSheet();
    if (points.some(({ x, y }) => x > size.width || y > size.height)) throw boqOffSheet();
  }

  private async recompute(
    tx: TenantTransaction,
    key: repository.SheetKey,
    mmPerPoint: number,
  ): Promise<void> {
    for (const row of await repository.measurementsOnSheet(tx, key)) {
      if (row.kind === 'count') continue;
      const multiplier = row.multiplier === null ? null : Number(row.multiplier);
      const measured = recomputed(row, mmPerPoint, multiplier);
      await tx.update(boqMeasurement).set(measured).where(eq(boqMeasurement.id, row.id));
    }
  }

  private async stored(
    tx: TenantTransaction,
    drawing: MeasurableRevision,
    id: string,
    expectedRowVersion: number,
  ): Promise<repository.StoredMeasurement> {
    const row = await repository.findMeasurement(tx, id);
    if (row?.revisionId !== drawing.revisionId) throw boqMeasurementNotFound();
    if (row.rowVersion !== expectedRowVersion)
      throw new StaleVersionError(expectedRowVersion, row.rowVersion);
    return row;
  }

  private note(tx: TenantTransaction, caller: BoqCaller, note: MeasureNote): Promise<void> {
    return noteMeasure(this.deps.audit, tx, caller, note);
  }
}
