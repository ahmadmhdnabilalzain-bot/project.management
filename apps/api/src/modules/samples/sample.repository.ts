import type {
  MaterialSample,
  MaterialSampleChoices,
  MaterialSampleFields,
  SampleLogEntry,
} from '@pm/contracts';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import { organisations } from '../../platform/database/schema/organisations.js';
import { locationNodes } from '../../platform/database/schema/index.js';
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

/** The most places one form lists. */
const MAX_LISTED_LOCATIONS = 500;

const companyColumns = {
  id: organisations.id,
  nameEn: organisations.legalNameEn,
  nameAr: organisations.legalNameAr,
};
const placeColumns = {
  id: locationNodes.id,
  code: locationNodes.code,
  nameEn: locationNodes.nameEn,
  nameAr: locationNodes.nameAr,
};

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
  replacesSubmittalId: fields.replacesSubmittalId,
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
  replacesSubmittalId: row.replacesSubmittalId,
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

  /** The names of what the details point at, whether or not it is still offered. */
  async names(
    tx: TenantTransaction,
    sample: MaterialSample['sample'],
  ): Promise<Omit<MaterialSample['names'], 'replaces'>> {
    const [company] = await tx
      .select(companyColumns)
      .from(organisations)
      .where(eq(organisations.id, sample.responsibleOrganisationId));
    if (company === undefined) throw new Error('The responsible company of a sample is not read.');
    const ids = sample.usageLocationNodeIds;
    const usageLocations =
      ids.length === 0
        ? []
        : await tx
            .select(placeColumns)
            .from(locationNodes)
            .where(inArray(locationNodes.id, ids))
            .orderBy(asc(locationNodes.path), asc(locationNodes.id));
    const { nameEn, nameAr } = company;
    return { responsibleOrganisation: { nameEn, nameAr }, usageLocations };
  }

  async choices(
    tx: TenantTransaction,
    projectId: string,
    ownOrganisationId: string,
  ): Promise<MaterialSampleChoices> {
    const companies = await tx
      .selectDistinct(companyColumns)
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
          or(
            eq(participants.accessMode, 'record_only'),
            eq(participants.organisationId, ownOrganisationId),
          ),
        ),
      )
      .orderBy(asc(organisations.legalNameEn), asc(organisations.id));
    const places = await tx
      .select({ ...placeColumns, depth: locationNodes.depth })
      .from(locationNodes)
      .where(and(eq(locationNodes.projectId, projectId), isNull(locationNodes.deletedAt)))
      .orderBy(asc(locationNodes.path), asc(locationNodes.id))
      .limit(MAX_LISTED_LOCATIONS + 1);
    return {
      organisations: companies,
      locations: places.slice(0, MAX_LISTED_LOCATIONS),
      truncated: places.length > MAX_LISTED_LOCATIONS,
    };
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
