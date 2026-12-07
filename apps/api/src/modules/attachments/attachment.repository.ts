import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { Database } from '../../platform/database/database.js';
import { attachments } from '../../platform/database/schema/index.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentStatus } from './attachment-status.js';

export type NewAttachment = Omit<AttachmentRecord, 'updatedAt' | 'rowVersion'>;

export interface AttachmentTransition {
  readonly tenantId: string;
  readonly id: string;
  /** The update applies only if the row still has this status and version (optimistic concurrency). */
  readonly from: AttachmentStatus;
  readonly expectedRowVersion: number;
  readonly to: AttachmentStatus;
  readonly storageKey?: string;
  readonly now: Date;
}

/**
 * Persistence for attachment metadata. Every method opens its own short tenant transaction, so
 * no network call to object storage ever happens while a database transaction is open (Standards §8).
 */
export abstract class AttachmentRepository {
  abstract insert(attachment: NewAttachment, now: Date): Promise<AttachmentRecord>;
  /** `undefined` when the id does not exist in this tenant (row-level security hides other tenants). */
  abstract findById(tenantId: string, id: string): Promise<AttachmentRecord | undefined>;
  /** `undefined` when the row changed since it was read. */
  abstract transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined>;
}

@Injectable()
export class DrizzleAttachmentRepository extends AttachmentRepository {
  constructor(@Inject(Database) private readonly database: Database) {
    super();
  }

  async insert(attachment: NewAttachment, now: Date): Promise<AttachmentRecord> {
    const [row] = await this.database.withTenant(attachment.tenantId, (tx) =>
      tx
        .insert(attachments)
        .values({ ...attachment, createdAt: now, updatedAt: now })
        .returning(),
    );
    if (row === undefined) {
      throw new Error('Inserting an attachment returned no row.');
    }
    return row;
  }

  async findById(tenantId: string, id: string): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withTenant(tenantId, (tx) =>
      tx.select().from(attachments).where(eq(attachments.id, id)).limit(1),
    );
    return row;
  }

  async transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withTenant(change.tenantId, (tx) =>
      tx
        .update(attachments)
        .set({
          status: change.to,
          ...(change.storageKey === undefined ? {} : { storageKey: change.storageKey }),
          updatedAt: change.now,
          rowVersion: change.expectedRowVersion + 1,
        })
        .where(
          and(
            eq(attachments.id, change.id),
            eq(attachments.status, change.from),
            eq(attachments.rowVersion, change.expectedRowVersion),
          ),
        )
        .returning(),
    );
    return row;
  }
}
