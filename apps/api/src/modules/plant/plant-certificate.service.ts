/**
 * Certificates of a machine (design 3.3). One person records, another confirms (R-54), and only
 * once the file is attached and has passed its check. A certificate is never edited.
 */
import { randomUUID } from 'node:crypto';
import {
  type CreatePlantCertificate,
  mayCertify,
  type PlantAssetDetail,
  PLANT_LIST_MAX,
  type PlantCertificateBoard,
  plantCertificateStatusChangedV1,
} from '@pm/contracts';
import { and, eq, lte, ne } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import { plantCertificates } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { Clock } from '../../platform/events/clock.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { findSharedRecordFiles } from '../attachments/record-files.js';
import { PLANT_CERTIFICATE_RECORD_TYPE } from './persistence/schema.js';
import type { PlantAccess, PlantCaller } from './plant.access.js';
import { notePlant } from './plant.audit.js';
import {
  certificateDecided,
  certificateExpired,
  certificateFileRequired,
  certificateFilesChanged,
  demobilised,
  ownRecording,
  plantForbidden,
  plantNotFound,
  serialMismatch,
  typeMismatch,
} from './plant.errors.js';
import { certificateState } from './domain/certification.js';
import { describeBoardEntry } from './plant.describe.js';
import type { PlantReader } from './plant.reader.js';
import * as repository from './plant.repository.js';
import type { StoredAsset, StoredCertificate } from './plant.repository.js';

export const PLANT_CERTIFICATE_SERIES = 'PCERT';

const NEVER_SHOWN: readonly string[] = ['infected', 'rejected', 'deleted'];

export interface PlantCertificateDependencies {
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly access: Pick<PlantAccess, 'require'>;
  readonly reader: Pick<PlantReader, 'context' | 'detail'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly clock: Clock;
}

export type CertificateDecision =
  | { readonly outcome: 'verified'; readonly attachmentIds: readonly string[] }
  | { readonly outcome: 'rejected'; readonly reason: string };

export class PlantCertificateService {
  constructor(private readonly deps: PlantCertificateDependencies) {}

  async board(tx: TenantTransaction, caller: PlantCaller): Promise<PlantCertificateBoard> {
    await this.deps.access.require(tx, caller, 'plant_certificate:view');
    // One more than the board holds, to say when it is cut.
    const found = await repository.boardCertificates(tx, PLANT_LIST_MAX + 1);
    const context = await this.deps.reader.context(tx, caller);
    return {
      items: found.slice(0, PLANT_LIST_MAX).map((one) => describeBoardEntry(one, context)),
      truncated: found.length > PLANT_LIST_MAX,
    };
  }

  async record(
    tx: TenantTransaction,
    caller: PlantCaller,
    assetId: string,
    input: CreatePlantCertificate,
  ): Promise<PlantAssetDetail> {
    await this.deps.access.require(tx, caller, 'plant_certificate:create');
    const asset = await this.lockAsset(tx, assetId);
    const { companies } = await this.deps.reader.context(tx, caller);
    if (!companies.mayActFor(caller.principal.orgId, asset.userOrgId)) throw plantForbidden();
    if (!mayCertify(asset.category, input.certificateType)) throw typeMismatch();
    if (asset.certRequired && input.serialNoOnCertificate !== asset.serialNo) {
      throw serialMismatch();
    }
    const id = randomUUID();
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId: caller.projectId,
      series: PLANT_CERTIFICATE_SERIES,
    });
    try {
      await tx.insert(plantCertificates).values({
        ...input,
        accreditationRef: input.accreditationRef ?? null,
        id,
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        assetId: asset.id,
        ref: formatted,
        recordedBy: caller.principal.userId,
        recordedOrgId: caller.principal.orgId,
        recordedAt: this.deps.clock.now(),
      });
    } catch (error) {
      if (isUniqueViolation(error, 'plant_certificates_number_live_uq')) {
        throw new RequestValidationError([
          { path: 'certificateNo', message: 'This certificate is already recorded.' },
        ]);
      }
      throw error;
    }
    await this.note(tx, caller, 'plant_certificate.recorded', id, { assetId: asset.id });
    return this.deps.reader.detail(tx, caller, asset.id);
  }

  async decide(
    tx: TenantTransaction,
    caller: PlantCaller,
    certificateId: string,
    decision: CertificateDecision,
    expectedRowVersion: number,
  ): Promise<PlantAssetDetail> {
    await this.deps.access.require(tx, caller, 'plant_certificate:verify');
    const found = await repository.findCertificate(tx, certificateId);
    if (found === undefined) throw plantNotFound();
    // The machine is locked first, by every writer, then the certificate is read again.
    const asset = await this.lockAsset(tx, found.assetId);
    const certificate = await repository.findCertificate(tx, certificateId);
    if (certificate === undefined) throw plantNotFound();
    if (certificate.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, certificate.rowVersion);
    }
    if (certificate.status !== 'pending_verification') throw certificateDecided();
    if (certificate.recordedBy === caller.principal.userId) throw ownRecording();
    const seen =
      decision.outcome === 'verified'
        ? await this.assertConfirmable(tx, asset, certificate, decision.attachmentIds)
        : undefined;
    const now = this.deps.clock.now();
    const [decided] = await tx
      .update(plantCertificates)
      .set({
        status: decision.outcome,
        decidedBy: caller.principal.userId,
        decidedAt: now,
        rejectionReason: decision.outcome === 'rejected' ? decision.reason : null,
        verifiedFileIds: seen === undefined ? null : [...seen],
      })
      .where(eq(plantCertificates.id, certificate.id))
      .returning({ rowVersion: plantCertificates.rowVersion });
    if (decided === undefined) throw plantNotFound();
    if (decision.outcome === 'verified') {
      await this.replaceOlder(tx, certificate);
      await this.announceVerified(tx, caller, asset, certificate, decided.rowVersion);
    }
    await this.note(tx, caller, `plant_certificate.${decision.outcome}`, certificate.id, {
      assetId: asset.id,
      ...(seen === undefined ? {} : { attachmentIds: seen }),
    });
    return this.deps.reader.detail(tx, caller, asset.id);
  }

  private async announceVerified(
    tx: TenantTransaction,
    caller: PlantCaller,
    asset: StoredAsset,
    certificate: StoredCertificate,
    version: number,
  ): Promise<void> {
    const today = dubaiDateOf(this.deps.clock.now());
    const state = certificateState({ status: 'verified', validTo: certificate.validTo }, today);
    await this.deps.outbox.emit(tx, plantCertificateStatusChangedV1, {
      aggregateId: certificate.id,
      aggregateVersion: version,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: {
        asset_id: asset.id,
        category: asset.category,
        cert_type: certificate.certificateType,
        valid_to: certificate.validTo,
        // A certificate that ran out is refused above, so a confirmed one is in date.
        status: state === 'expiring' ? 'expiring' : 'verified',
      },
    });
  }

  /** The files confirmed, or the reason the certificate cannot be confirmed. */
  private async assertConfirmable(
    tx: TenantTransaction,
    asset: StoredAsset,
    certificate: StoredCertificate,
    named: readonly string[],
  ): Promise<readonly string[]> {
    // The machine may have changed since the certificate was recorded.
    if (asset.certRequired && certificate.serialNoOnCertificate !== asset.serialNo) {
      throw serialMismatch();
    }
    if (certificate.validTo < dubaiDateOf(this.deps.clock.now())) throw certificateExpired();
    const files = await findSharedRecordFiles(tx, PLANT_CERTIFICATE_RECORD_TYPE, certificate.id);
    // A refused or removed file is never shown; any other is part of what is confirmed.
    const present = files.filter((file) => !NEVER_SHOWN.includes(file.status));
    if (!present.some((file) => file.status === 'clean')) throw certificateFileRequired();
    const seen = new Set(named);
    const exact = present.length === seen.size && present.every((file) => seen.has(file.id));
    if (!exact || present.some((file) => file.status !== 'clean')) throw certificateFilesChanged();
    return present.map((file) => file.id);
  }

  /**
   * A certificate that covers today replaces those of its type that end no later. One that starts
   * later replaces nothing yet, so the machine is never left uncovered.
   */
  private async replaceOlder(tx: TenantTransaction, newer: StoredCertificate): Promise<void> {
    if (newer.validFrom > dubaiDateOf(this.deps.clock.now())) return;
    await tx
      .update(plantCertificates)
      .set({ status: 'superseded' })
      .where(
        and(
          eq(plantCertificates.assetId, newer.assetId),
          eq(plantCertificates.certificateType, newer.certificateType),
          eq(plantCertificates.status, 'verified'),
          lte(plantCertificates.validTo, newer.validTo),
          ne(plantCertificates.id, newer.id),
        ),
      );
  }

  private async lockAsset(tx: TenantTransaction, assetId: string): Promise<StoredAsset> {
    const asset = await repository.findAsset(tx, assetId, { lock: true });
    if (asset === undefined) throw plantNotFound();
    if (asset.demobilisedOn !== null) throw demobilised();
    return asset;
  }

  private note(
    tx: TenantTransaction,
    caller: PlantCaller,
    action: string,
    id: string,
    detail?: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    const record = { type: PLANT_CERTIFICATE_RECORD_TYPE, id };
    return notePlant(this.deps.audit, tx, caller, action, record, detail);
  }
}
