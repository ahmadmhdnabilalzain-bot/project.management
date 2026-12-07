import type { AttachmentCaller, AttachmentRecord, RecordReference } from './attachment.model.js';

/**
 * Object-level authorisation for attachments (ADR-0005, S01 R-17: an attachment is visible only
 * through a parent record the caller may read). Implemented by `ParentRecordAccessPolicy`.
 */
export abstract class AttachmentAccessPolicy {
  /** May the caller attach a file to this record (and does the record exist for them)? */
  abstract canAttach(caller: AttachmentCaller, record: RecordReference): Promise<boolean>;
  /** May the caller see this attachment? `false` is reported as 404, so ids cannot be probed (D-04). */
  abstract canView(caller: AttachmentCaller, attachment: AttachmentRecord): Promise<boolean>;
}

/** Time and identifiers are injected so tests control them (Standards §2). */
export abstract class AttachmentRuntime {
  abstract now(): Date;
  abstract newId(): string;
}

/**
 * The seam for `Idempotency-Key` (docs/api/conventions.md). A retried unsafe request with the same
 * key must return the first result. The platform idempotency store (PR #107) is not on main yet, so
 * the module binds {@link NoIdempotencyStore}, which runs the work once per call and replays
 * nothing. When #107 lands, bind an adapter over its store here; no route or service changes.
 */
export abstract class AttachmentIdempotency {
  abstract run<T>(
    scope: { readonly tenantId: string; readonly userId: string; readonly operation: string },
    key: string | undefined,
    work: () => Promise<T>,
  ): Promise<T>;
}

/** The seam's placeholder until #107: it never replays, so a retried create issues a second slot. */
export class NoIdempotencyStore extends AttachmentIdempotency {
  run<T>(
    _scope: { readonly tenantId: string; readonly userId: string; readonly operation: string },
    _key: string | undefined,
    work: () => Promise<T>,
  ): Promise<T> {
    return work();
  }
}
