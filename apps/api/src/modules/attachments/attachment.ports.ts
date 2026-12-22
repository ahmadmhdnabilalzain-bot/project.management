import type { AttachmentCaller, RecordReference } from './attachment.model.js';

/**
 * Object-level authorisation for attachments (ADR-0005, S01 R-17: an attachment is visible only
 * through a parent record the caller may read). Implemented by `ParentRecordAccessPolicy`.
 */
export abstract class AttachmentAccessPolicy {
  /** Whether files of this record type live in the grant-protected table. */
  abstract isGrantProtected(recordType: string): boolean;
  /** May the caller attach a file to this record (and does the record exist for them)? */
  abstract canAttach(caller: AttachmentCaller, record: RecordReference): Promise<boolean>;
  /** May the caller see this attachment? `false` is reported as 404, so ids cannot be probed (D-04). */
  abstract canView(caller: AttachmentCaller, attachment: RecordReference): Promise<boolean>;
}

/** Time and identifiers are injected so tests control them (Standards §2). */
export abstract class AttachmentRuntime {
  abstract now(): Date;
  abstract newId(): string;
}
