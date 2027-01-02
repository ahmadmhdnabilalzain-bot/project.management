import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { AttachmentCaller, RecordReference } from './attachment.model.js';

/**
 * Object-level authorisation for attachments (ADR-0005, S01 R-17: an attachment is visible only
 * through a parent record the caller may read). Implemented by `ParentRecordAccessPolicy`.
 */
export abstract class AttachmentAccessPolicy {
  /** Whether files of this record type live in the grant-protected table. */
  abstract isGrantProtected(recordType: string): boolean;
  /** False when the record's own module serves the files of this type. */
  abstract allowsGeneralDownload(recordType: string): boolean;
  /** May the caller attach a file to this record (and does the record exist for them)? */
  /** Whether the record still takes new files. Asked only of a caller who may attach. */
  abstract takesFiles(caller: AttachmentCaller, record: RecordReference): Promise<boolean>;
  abstract canAttach(caller: AttachmentCaller, record: RecordReference): Promise<boolean>;
  /** May the caller see this attachment? `false` is reported as 404, so ids cannot be probed (D-04). */
  abstract canView(caller: AttachmentCaller, attachment: RecordReference): Promise<boolean>;
  /** False when the record's module keeps this one file from the caller; asked after `canView`. */
  abstract mayReadFile(
    caller: AttachmentCaller,
    file: { readonly id: string; readonly recordType: string },
  ): Promise<boolean>;
  /** Of a list of files of one record type, those `mayReadFile` would allow. */
  abstract readableFiles<F extends { readonly id: string }>(
    caller: AttachmentCaller,
    recordType: string,
    files: readonly F[],
  ): Promise<F[]>;
  /** Whether the list of a record of this type leaves out what `mayReadFile` refuses. */
  abstract listsReadableOnly(recordType: string): boolean;
  /**
   * For a grant-protected record only: throws unless its module lets this company add a file now.
   * Run it in the transaction that writes the row; it locks the parent.
   */
  abstract assertAdmits(
    tx: TenantTransaction,
    caller: AttachmentCaller,
    record: RecordReference,
  ): Promise<void>;
}

/** Time and identifiers are injected so tests control them (Standards §2). */
export abstract class AttachmentRuntime {
  abstract now(): Date;
  abstract newId(): string;
}
