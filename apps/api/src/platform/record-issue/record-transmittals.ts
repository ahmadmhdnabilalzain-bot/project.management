/**
 * Sending another module's records for record, by one transmittal. Document control provides it and
 * decides which company may receive each file; while it is switched off, nothing is sent.
 */
import { Module } from '@nestjs/common';
import type { TransmittalAddressee } from '@pm/contracts';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/** The record a file belongs to. */
interface IssuedRecord {
  readonly recordType: string;
  readonly recordId: string;
  readonly ref: string;
  readonly disciplineCode: string | null;
}

/**
 * One file to send. `shared`: a file of a record every company of the project reads, listed and
 * printed with the record's title and revision given here. `drawing`: a revision of the drawing
 * register, which a company reads only once it was given it; it is listed and printed with the
 * register's own number, title and revision.
 */
export type RecordIssueFile = IssuedRecord &
  (
    | {
        readonly source: 'shared';
        readonly attachmentId: string;
        readonly title: string;
        readonly revisionRef: string;
      }
    | { readonly source: 'drawing'; readonly drawingRevisionId: string }
  );

export interface RecordIssue {
  readonly tenantId: string;
  readonly projectId: string;
  readonly fromOrgId: string;
  readonly userId: string;
  readonly recipients: readonly TransmittalAddressee[];
  readonly files: readonly RecordIssueFile[];
}

export interface SentFile {
  readonly file: RecordIssueFile;
  readonly documentVersionId: string;
  readonly fileSha256: string;
  readonly revisionRef: string;
}

export interface SentRecords {
  readonly transmittalId: string;
  /** One for each file asked for, in that order. */
  readonly files: readonly SentFile[];
}

export interface RecordTransmittalSource {
  /**
   * Sends the files for record in the caller's transaction, or nothing: a file that is not ready or
   * that a recipient may not read refuses the whole issue.
   */
  issueForRecord(tx: TenantTransaction, issue: RecordIssue): Promise<SentRecords>;
}

export class RecordTransmittals implements RecordTransmittalSource {
  private source: RecordTransmittalSource | undefined;

  provide(source: RecordTransmittalSource): void {
    if (this.source !== undefined) throw new Error('Record transmittals already have a source.');
    this.source = source;
  }

  issueForRecord(tx: TenantTransaction, issue: RecordIssue): Promise<SentRecords> {
    if (this.source === undefined) throw new Error('No module sends transmittals.');
    return this.source.issueForRecord(tx, issue);
  }
}

/** One for the application: the module that sends and the modules that ask. */
@Module({
  providers: [{ provide: RecordTransmittals, useFactory: () => new RecordTransmittals() }],
  exports: [RecordTransmittals],
})
export class RecordTransmittalsModule {}
