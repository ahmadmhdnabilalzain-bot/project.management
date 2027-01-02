import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { NumberingService, RecordNumber } from '../../platform/numbering/index.js';

/**
 * The record types quality numbers and their series codes (design 04 §2.3, spec 04 §4.1).
 * `XIR` for external records is a proposal (design 04 §9.3), so it is not registered here.
 */
export const QUALITY_SERIES = {
  wir: 'WIR',
  mir: 'MIR',
  ncr: 'NCR',
  capa: 'CAPA',
  snag: 'SNAG',
  itp: 'ITP',
} as const;

export type QualityRecordType = keyof typeof QUALITY_SERIES;

/**
 * The port quality allocates references through (design 04 §8 S1). A record module calls it inside
 * the transaction that inserts the record, so a rollback also rolls the number back. Quality never
 * owns a sequence table (R8). The abstract class is the injection token.
 */
export abstract class QualityNumbering {
  abstract allocate(
    tx: TenantTransaction,
    projectId: string,
    recordType: QualityRecordType,
  ): Promise<RecordNumber>;
}

/** The real adapter: forwards to the platform `NumberingService` with the type's series. */
export class PlatformQualityNumbering extends QualityNumbering {
  constructor(private readonly numbering: Pick<NumberingService, 'allocateNumber'>) {
    super();
  }

  allocate(
    tx: TenantTransaction,
    projectId: string,
    recordType: QualityRecordType,
  ): Promise<RecordNumber> {
    return this.numbering.allocateNumber(tx, { projectId, series: QUALITY_SERIES[recordType] });
  }
}
