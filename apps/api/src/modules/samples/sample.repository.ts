import type { MaterialSample, MaterialSampleFields, SampleLogEntry } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { submittals } from '../document-control/index.js';
import { sampleLogEntries, sampleRevisionDetails, sampleUsageLocations } from './sample.schema.js';

/** Which revision a row belongs to, and who writes it. */
export interface PartKey {
  readonly tenantId: string;
  readonly projectId: string;
  readonly submittalRevisionId: string;
  readonly createdBy: string;
}

const detailsOf = (fields: MaterialSampleFields) => ({
  categoryCode: fields.categoryCode,
  systemCode: fields.systemCode,
  sampleKind: fields.sampleKind,
  responsibleOrgId: fields.responsibleOrganisationId,
  materialNameEn: fields.materialNameEn,
  materialNameAr: fields.materialNameAr,
  manufacturer: fields.manufacturer,
  modelRef: fields.model,
  colourFinish: fields.colourFinish,
  supplierName: fields.supplierName,
  countryOfOrigin: fields.countryOfOrigin,
  boqItemRef: fields.boqItemRef,
  testCertificateExpected: fields.testCertificateExpected,
  photosPriceFreeConfirmed: fields.photosPriceFreeConfirmed,
  relatedMasSubmittalId: fields.relatedMasSubmittalId,
  appliesProjectWide: fields.appliesProjectWide,
});

const fieldsOf = (
  row: typeof sampleRevisionDetails.$inferSelect,
  usageLocationNodeIds: string[],
): MaterialSample['sample'] => ({
  categoryCode: row.categoryCode,
  systemCode: row.systemCode,
  sampleKind: row.sampleKind,
  responsibleOrganisationId: row.responsibleOrgId,
  materialNameEn: row.materialNameEn,
  materialNameAr: row.materialNameAr,
  manufacturer: row.manufacturer,
  model: row.modelRef,
  colourFinish: row.colourFinish,
  supplierName: row.supplierName,
  countryOfOrigin: row.countryOfOrigin,
  boqItemRef: row.boqItemRef,
  testCertificateExpected: row.testCertificateExpected,
  photosPriceFreeConfirmed: row.photosPriceFreeConfirmed,
  relatedMasSubmittalId: row.relatedMasSubmittalId,
  appliesProjectWide: row.appliesProjectWide,
  usageLocationNodeIds,
});

/** Reads and writes the sample's own rows; row security decides which of them are seen. */
export class SampleRepository {
  async find(tx: TenantTransaction, revisionId: string): Promise<MaterialSample['sample'] | null> {
    const [row] = await tx
      .select()
      .from(sampleRevisionDetails)
      .where(eq(sampleRevisionDetails.submittalRevisionId, revisionId));
    if (row === undefined) return null;
    const locations = await tx
      .select({ id: sampleUsageLocations.locationNodeId })
      .from(sampleUsageLocations)
      .where(eq(sampleUsageLocations.submittalRevisionId, revisionId))
      .orderBy(asc(sampleUsageLocations.locationNodeId));
    return fieldsOf(
      row,
      locations.map(({ id }) => id),
    );
  }

  /** Writes the whole of the sample details of one draft revision. */
  async save(
    tx: TenantTransaction,
    key: PartKey,
    fields: MaterialSampleFields,
    at: Date,
  ): Promise<void> {
    const values = { ...detailsOf(fields), updatedAt: at };
    await tx
      .insert(sampleRevisionDetails)
      .values({ ...key, ...values, createdAt: at })
      .onConflictDoUpdate({
        target: [sampleRevisionDetails.tenantId, sampleRevisionDetails.submittalRevisionId],
        set: values,
      });
    await tx
      .delete(sampleUsageLocations)
      .where(eq(sampleUsageLocations.submittalRevisionId, key.submittalRevisionId));
    const ids = [...new Set(fields.usageLocationNodeIds)];
    if (ids.length === 0) return;
    await tx
      .insert(sampleUsageLocations)
      .values(ids.map((locationNodeId) => ({ ...key, locationNodeId, createdAt: at })));
  }

  async log(tx: TenantTransaction, revisionId: string): Promise<SampleLogEntry[]> {
    const rows = await tx
      .select()
      .from(sampleLogEntries)
      .where(eq(sampleLogEntries.submittalRevisionId, revisionId))
      .orderBy(asc(sampleLogEntries.createdAt), asc(sampleLogEntries.id));
    return rows.map((row) => ({
      id: row.id,
      description: row.description,
      receivedOn: row.receivedOn,
      location: row.location,
      recordedAt: row.createdAt.toISOString(),
    }));
  }

  /**
   * Holds the submittal's row, which every change of its state takes first, so what is read after
   * this stays true until the transaction ends.
   */
  async lockSubmittal(tx: TenantTransaction, submittalId: string): Promise<void> {
    await tx
      .select({ id: submittals.id })
      .from(submittals)
      .where(eq(submittals.id, submittalId))
      .for('update');
  }

  async addLogEntry(
    tx: TenantTransaction,
    entry: PartKey & {
      readonly id: string;
      readonly description: string;
      readonly receivedOn: string;
      readonly location: string;
      readonly createdAt: Date;
    },
  ): Promise<void> {
    await tx.insert(sampleLogEntries).values(entry);
  }

  /** Whether the company is on the project only as a record, so another company enters for it. */
  async isRecordOnly(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ accessMode: participants.accessMode })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.length > 0 && rows.every(({ accessMode }) => accessMode === 'record_only');
  }
}
