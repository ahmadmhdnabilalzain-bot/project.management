import { Injectable } from '@nestjs/common';
import type { Permission, ResourceContext } from '@pm/policy';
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
}

export interface AttachableRecordType {
  /** The `record_type` stored on attachments, for example `rfi`. Lower-case snake case. */
  readonly recordType: string;
  readonly recordClass: AttachableRecordClass;
  /**
   * The read permission on the parent record, for example `rfi:view`. A file is as private as its
   * record, so viewing or adding one needs this as well as the attachment permission (spec 01 R-17).
   */
  readonly parentViewPermission: Permission;
  /**
   * The write or decision permission on the parent record that a caller must also hold to attach a
   * file, for example `rfi:edit` (spec 01 section 3.3.1: `attachment:add` applies only to records on
   * which the role has another action that writes or decides; `requiresParentWriteAction`).
   */
  readonly parentWritePermission: Permission;
  /**
   * Loads the record's attributes (tenant, project, owner organisation, discipline, location, ...;
   * never field values) so the policy service can decide on it. Runs under the request's row-level
   * security. Resolve to `undefined` when the record does not exist or the database hides it.
   */
  readonly resolve: (
    scope: RecordScope,
    recordId: string,
  ) => Promise<ResourceContext | undefined> | ResourceContext | undefined;
}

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
    if (!RECORD_TYPE_PATTERN.test(entry.recordType)) {
      throw new AttachmentRecordTypeNotRegisteredError(entry.recordType);
    }
    // The type check guards compile time; this guards a JavaScript caller or a stale cast.
    if (!['WSH', 'GRT'].includes(entry.recordClass)) {
      throw new Error(
        `Record type "${entry.recordType}" declares class "${entry.recordClass as string}", which attachments do not support yet.`,
      );
    }
    if (this.entries.has(entry.recordType)) {
      throw new Error(`Record type "${entry.recordType}" is already registered for attachments.`);
    }
    this.entries.set(entry.recordType, entry);
  }

  get(recordType: string): AttachableRecordType | undefined {
    return this.entries.get(recordType);
  }

  types(): string[] {
    return [...this.entries.keys()].sort();
  }
}
