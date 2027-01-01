import { Injectable } from '@nestjs/common';
import type { Permission, Principal, ResourceContext } from '@pm/policy';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { AttachmentRecordTypeNotRegisteredError } from './attachment.errors.js';

/**
 * The table class of the records a type refers to (ADR-0005 Amendment 2). Files on `WSH` records
 * live in `attachments`, on `GRT` records in `grt_attachments`. CON and PRV have no sibling table
 * yet, so a module cannot register those classes.
 */
export type AttachableRecordClass = 'WSH' | 'GRT';

/** Where a record lives: the tenant and project of the request, both resolved by the server. */
export interface RecordScope {
  readonly tenantId: string;
  readonly projectId: string;
  /** The caller's company: a resolver of a GRT record binds it, or the record is hidden. */
  readonly partyOrgId?: string;
  /**
   * The caller, when the request is one of theirs: for a record whose reach depends on the
   * person, such as one a discipline-limited role sees only where it names no discipline.
   */
  readonly principal?: Principal;
}

/** A company asking to add a file to a record, both ids already resolved by the server. */
export interface FileAdmissionRequest {
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordId: string;
  /** The acting company, from the authenticated principal. */
  readonly partyOrgId: string;
  readonly userId: string;
}

/** What the parent's module says about adding a file now. */
export interface FileAdmission {
  /** The company that owns the record. Any other company is refused unless `guestMayAdd`. */
  readonly ownerOrgId: string;
  /** Whether the record still takes files; a submitted revision does not. */
  readonly open: boolean;
  /** Set to let the asking company, which does not own the record, add a file. */
  readonly guestMayAdd?: boolean;
}

/**
 * Asked inside the transaction that adds the file, which is bound to the tenant, the project and
 * the company. It must lock the parent row, so that a submit and an upload cannot pass each other.
 * `undefined` means there is no such record for this company.
 */
export type AdmitFile = (
  tx: TenantTransaction,
  request: FileAdmissionRequest,
) => Promise<FileAdmission | undefined>;

/** The maker of a record, for as long as its module says the record is still theirs. */
export interface RecordAuthor {
  /** What they need instead of the parent permissions, for example `blocker:create`. */
  readonly permission: Permission;
  /** Answers for one person acting for one company, never for a company as a whole. */
  readonly holds: (scope: RecordScope, recordId: string, userId: string) => Promise<boolean>;
}

interface AttachableRecordBase {
  /** The `record_type` stored on attachments, for example `rfi`. Lower-case snake case. */
  readonly recordType: string;
  /**
   * The read permission on the parent record, for example `rfi:view`. A file is as private as its
   * record, so viewing or adding one needs this as well as the attachment permission (spec 01 R-17).
   */
  readonly parentViewPermission: Permission;
  /**
   * The write or decision permission on the parent record that a caller must also hold to attach a
   * file, for example `rfi:edit` (spec 01 section 3.3.1: `attachment:add` applies only to records on
   * which the role has another action that writes or decides; `requiresParentWriteAction`).
   * A list means any one of them, for a record two sides work on.
   */
  readonly parentWritePermission: Permission | readonly Permission[];
  /**
   * Set when whoever made a record may add files to it and read them without the two parent
   * permissions above: a role may raise a record and not hold the register it goes into. The
   * attachment permission and {@link resolve} still apply.
   */
  readonly author?: RecordAuthor;
  /**
   * Set when a file of this record must not leave through the attachment download: the record's own
   * module decides which copy may be fetched, and serves it. The attachment routes then show a
   * file only to the company that uploaded it.
   */
  readonly generalDownload?: 'refused';
  /**
   * Set when a file may be narrower than its record, such as a document that reports a result not
   * every holder of the record is told yet. Asked for every file a caller reads or downloads by
   * its id; `false` answers as for a file that does not exist.
   */
  readonly mayReadFile?: (scope: RecordScope, fileId: string) => Promise<boolean>;
  /**
   * The same answer as `mayReadFile` for many files at once: the ids the caller may read. A list
   * asks this where it is set, so that a page of files costs one transaction and not one each.
   */
  readonly readableFiles?: (
    scope: RecordScope,
    fileIds: readonly string[],
  ) => Promise<ReadonlySet<string>>;
  /**
   * With `mayReadFile`: a file the caller may not read is left out of the record's list too, where
   * its name alone would tell what is withheld.
   */
  readonly listsReadableOnly?: true;
  /**
   * Set when a record stops taking files, such as a closed one. Asked after the caller was found
   * allowed, when a slot is asked for and when the upload is confirmed; `false` answers
   * `ATTACHMENT_RECORD_CLOSED`. A grant-protected record says it in `admitFile` instead.
   */
  readonly takesFiles?: (scope: RecordScope, recordId: string) => Promise<boolean>;
  /**
   * Loads the record's attributes (tenant, project, owner organisation, discipline, location, ...;
   * never field values) so the policy service can decide on it. Runs under the request's row-level
   * security. Resolve to `undefined` when the record does not exist or the database hides it.
   */
  readonly resolve: (
    scope: RecordScope,
    recordId: string,
    /**
     * Whether the record is asked about to read a file or to add one, for a record that every
     * holder reads whatever their discipline but only some may write.
     */
    purpose?: 'read' | 'write',
  ) => Promise<ResourceContext | undefined> | ResourceContext | undefined;
}

/** A grant-protected type must say whether a record takes files: there is no default "yes". */
export type AttachableRecordType = AttachableRecordBase &
  (
    | {
        readonly recordClass: 'WSH';
        readonly admitFile?: never;
        readonly canonicalCopy?: never;
        readonly drawingConversion?: never;
      }
    | {
        readonly recordClass: 'GRT';
        readonly admitFile: AdmitFile;
        /** Each uploaded PDF of this record gets a canonical copy once it is clean. */
        readonly canonicalCopy?: boolean;
        /** A DXF file of this record type is made into a PDF. */
        readonly drawingConversion?: boolean;
      }
  );

const RECORD_TYPE_PATTERN = /^[a-z][a-z0-9_]{1,62}$/;

/**
 * The allow-list of record types that may carry attachments. A module must register its type
 * and class here, at startup, before a file can be attached to its records. An unknown type is
 * refused, so nothing can attach to a table nobody reviewed.
 */
@Injectable()
export class AttachableRecordRegistry {
  private readonly entries = new Map<string, AttachableRecordType>();

  register(entry: AttachableRecordType): void {
    const { recordType } = entry;
    if (!RECORD_TYPE_PATTERN.test(recordType)) {
      throw new AttachmentRecordTypeNotRegisteredError(recordType);
    }
    // The type check guards compile time; this guards a JavaScript caller or a stale cast.
    if (!['WSH', 'GRT'].includes(entry.recordClass)) {
      throw new Error(
        `Record type "${recordType}" declares class "${entry.recordClass as string}", which attachments do not support yet.`,
      );
    }
    if (entry.recordClass === 'GRT' && typeof entry.admitFile !== 'function') {
      throw new Error(`Record type "${recordType}" is grant-protected and needs admitFile.`);
    }
    if (this.entries.has(recordType)) {
      throw new Error(`Record type "${recordType}" is already registered for attachments.`);
    }
    this.entries.set(recordType, entry);
  }

  get(recordType: string): AttachableRecordType | undefined {
    return this.entries.get(recordType);
  }

  types(): string[] {
    return [...this.entries.keys()].sort();
  }
}
