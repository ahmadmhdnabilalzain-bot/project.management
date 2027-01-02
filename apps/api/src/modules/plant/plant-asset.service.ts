/** The machines of the register: registering, changing, moving and demobilising them. */
import { randomUUID } from 'node:crypto';
import {
  type CreatePlantAsset,
  type MovePlantAsset,
  PLANT_LIST_MAX,
  type PlantAssetDetail,
  type PlantAssetList,
  type UpdatePlantAsset,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import { plantAssetMoves, plantAssets } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { certificationOf, needsCertificate } from './domain/certification.js';
import { PLANT_ASSET_RECORD_TYPE } from './persistence/schema.js';
import type { PlantAccess, PlantCaller } from './plant.access.js';
import { notePlant } from './plant.audit.js';
import { describeAsset } from './plant.describe.js';
import {
  certificateRequired,
  demobilised,
  invalidCompany,
  plantForbidden,
  plantNotFound,
  serialDuplicate,
} from './plant.errors.js';
import type { PlantReader } from './plant.reader.js';
import * as repository from './plant.repository.js';
import type { StoredAsset } from './plant.repository.js';

export const PLANT_SERIES = 'EQP';

export interface PlantAssetDependencies {
  readonly access: Pick<PlantAccess, 'require' | 'requireSee' | 'may'>;
  readonly reader: Pick<PlantReader, 'context' | 'detail'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly clock: Clock;
}

const referenceInvalid = (path: string) =>
  new RequestValidationError([{ path, message: 'There is no such place on this project.' }]);

function assertSerial(certRequired: boolean, serialNo: string | null): void {
  if (certRequired && serialNo === null) {
    throw new RequestValidationError([
      { path: 'serialNo', message: 'A machine that needs a certificate needs a serial number.' },
    ]);
  }
}

/** Two machines of one owner with one serial number are one machine registered twice. */
async function onceOnly<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error, 'plant_assets_serial_live_uq')) throw serialDuplicate();
    throw error;
  }
}

export class PlantAssetService {
  constructor(private readonly deps: PlantAssetDependencies) {}

  async list(tx: TenantTransaction, caller: PlantCaller): Promise<PlantAssetList> {
    await this.deps.access.requireSee(tx, caller);
    const context = await this.deps.reader.context(tx, caller);
    // One more than the list holds, to say when it is cut.
    const found = await repository.listAssets(tx, PLANT_LIST_MAX + 1);
    const assets = found.slice(0, PLANT_LIST_MAX);
    const certificates = await repository.certificatesOf(
      tx,
      assets.map((asset) => asset.id),
    );
    const byAsset = Map.groupBy(certificates, (one) => one.assetId);
    const mayCreate = this.deps.access.may(caller, 'plant:create');
    const mayChoose = mayCreate || this.deps.access.may(caller, 'plant:assign');
    const everyone = context.companies.all();
    const locations = await repository.listLocations(tx, caller.projectId);
    return {
      items: assets.map((asset) => describeAsset(asset, byAsset.get(asset.id) ?? [], context)),
      truncated: found.length > PLANT_LIST_MAX,
      mayCreate,
      choices: {
        users: mayChoose
          ? everyone.filter((one) =>
              context.companies.mayActFor(caller.principal.orgId, one.organisationId),
            )
          : [],
        owners: mayChoose ? everyone : [],
        locations: mayChoose
          ? locations.filter((one) => !one.removed).map(({ removed: _removed, ...one }) => one)
          : [],
      },
    };
  }

  async get(
    tx: TenantTransaction,
    caller: PlantCaller,
    assetId: string,
  ): Promise<PlantAssetDetail> {
    await this.deps.access.requireSee(tx, caller);
    return this.deps.reader.detail(tx, caller, assetId);
  }

  async create(
    tx: TenantTransaction,
    caller: PlantCaller,
    input: CreatePlantAsset,
  ): Promise<PlantAssetDetail> {
    await this.deps.access.require(tx, caller, 'plant:create');
    const { companies } = await this.deps.reader.context(tx, caller);
    if (!companies.onProject(input.userOrgId)) throw invalidCompany('userOrgId');
    if (!companies.onProject(input.ownerOrgId)) throw invalidCompany('ownerOrgId');
    if (!companies.mayActFor(caller.principal.orgId, input.userOrgId)) throw plantForbidden();
    const certRequired = needsCertificate(input.category);
    const serialNo = input.serialNo ?? null;
    assertSerial(certRequired, serialNo);
    const id = randomUUID();
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId: caller.projectId,
      series: PLANT_SERIES,
    });
    await onceOnly(() =>
      tx.insert(plantAssets).values({
        id,
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        ref: formatted,
        ownership: input.ownership,
        category: input.category,
        makeModel: input.makeModel,
        serialNo,
        plateNo: input.plateNo ?? null,
        yearOfManufacture: input.yearOfManufacture ?? null,
        capacityValue: input.capacityValue ?? null,
        capacityUnit: input.capacityUnit ?? null,
        ownerOrgId: input.ownerOrgId,
        // A hired machine is its supplier's; an intermediary is not recorded yet.
        supplierOrgId: input.ownership === 'hired' ? input.ownerOrgId : null,
        userOrgId: input.userOrgId,
        recordedOrgId: caller.principal.orgId,
        expectedReleaseOn: input.expectedReleaseOn ?? null,
        certRequired,
        createdBy: caller.principal.userId,
        updatedBy: caller.principal.userId,
      }),
    );
    await this.note(tx, caller, 'plant_asset.registered', id, { category: input.category });
    return this.deps.reader.detail(tx, caller, id);
  }

  async update(
    tx: TenantTransaction,
    caller: PlantCaller,
    assetId: string,
    input: UpdatePlantAsset,
    expectedRowVersion: number,
  ): Promise<PlantAssetDetail> {
    const asset = await this.lockKept(tx, caller, 'plant:edit', assetId, expectedRowVersion);
    if (input.userOrgId !== undefined) {
      const { companies } = await this.deps.reader.context(tx, caller);
      if (!companies.onProject(input.userOrgId)) throw invalidCompany('userOrgId');
      if (!companies.mayActFor(caller.principal.orgId, input.userOrgId)) throw plantForbidden();
    }
    assertSerial(
      asset.certRequired,
      input.serialNo === undefined ? asset.serialNo : input.serialNo,
    );
    // A field that was not sent stays as it is.
    const changed = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== undefined),
    ) as Partial<typeof plantAssets.$inferInsert>;
    await onceOnly(() => this.write(tx, caller, asset.id, changed));
    await this.note(tx, caller, 'plant_asset.updated', asset.id, { fields: Object.keys(input) });
    return this.deps.reader.detail(tx, caller, asset.id);
  }

  async move(
    tx: TenantTransaction,
    caller: PlantCaller,
    assetId: string,
    input: MovePlantAsset,
    expectedRowVersion: number,
  ): Promise<PlantAssetDetail> {
    const asset = await this.lockKept(tx, caller, 'plant:assign', assetId, expectedRowVersion);
    const today = dubaiDateOf(this.deps.clock.now());
    const certificates = await repository.certificatesOf(tx, [asset.id]);
    const { state } = certificationOf(asset, certificates, today);
    if (!['not_required', 'certified', 'expiring'].includes(state)) throw certificateRequired();
    if (!(await repository.liveLocation(tx, caller.projectId, input.locationId))) {
      throw referenceInvalid('locationId');
    }
    if (input.locationId !== asset.locationNodeId) {
      await tx.insert(plantAssetMoves).values({
        id: randomUUID(),
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        assetId: asset.id,
        fromNodeId: asset.locationNodeId,
        toNodeId: input.locationId,
        movedAt: this.deps.clock.now(),
        movedBy: caller.principal.userId,
      });
      await this.write(tx, caller, asset.id, {
        locationNodeId: input.locationId,
        onSiteFrom: asset.onSiteFrom ?? today,
      });
      await this.note(tx, caller, 'plant_asset.moved', asset.id, {
        from: asset.locationNodeId,
        to: input.locationId,
      });
    }
    return this.deps.reader.detail(tx, caller, asset.id);
  }

  async demobilise(
    tx: TenantTransaction,
    caller: PlantCaller,
    assetId: string,
    expectedRowVersion: number,
  ): Promise<PlantAssetDetail> {
    const asset = await this.lockKept(tx, caller, 'plant:assign', assetId, expectedRowVersion);
    await this.write(tx, caller, asset.id, {
      demobilisedOn: dubaiDateOf(this.deps.clock.now()),
    });
    await this.note(tx, caller, 'plant_asset.demobilised', asset.id);
    return this.deps.reader.detail(tx, caller, asset.id);
  }

  /**
   * The machine, locked, for a change: of two writers, the second waits and then sees the first's
   * version.
   */
  private async lockKept(
    tx: TenantTransaction,
    caller: PlantCaller,
    permission: 'plant:edit' | 'plant:assign',
    assetId: string,
    expectedRowVersion: number,
  ): Promise<StoredAsset> {
    await this.deps.access.require(tx, caller, permission);
    const asset = await repository.findAsset(tx, assetId, { lock: true });
    if (asset === undefined) throw plantNotFound();
    const { companies } = await this.deps.reader.context(tx, caller);
    if (!companies.keeps(caller.principal.orgId, asset)) throw plantForbidden();
    if (asset.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, asset.rowVersion);
    }
    if (asset.demobilisedOn !== null) throw demobilised();
    return asset;
  }

  private async write(
    tx: TenantTransaction,
    caller: PlantCaller,
    assetId: string,
    values: Partial<typeof plantAssets.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(plantAssets)
      .set({ ...values, updatedBy: caller.principal.userId, updatedAt: this.deps.clock.now() })
      .where(eq(plantAssets.id, assetId));
  }

  private note(
    tx: TenantTransaction,
    caller: PlantCaller,
    action: string,
    id: string,
    detail?: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    const record = { type: PLANT_ASSET_RECORD_TYPE, id };
    return notePlant(this.deps.audit, tx, caller, action, record, detail);
  }
}
