/**
 * Which records have threads, and who may see one (ADR-0020 D3a). The module that owns a record
 * type registers it at startup; chat never reads another module's tables. A type nobody registered
 * has no threads.
 */
import { Injectable } from '@nestjs/common';
import type { ChatRecordType } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface RecordViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

export interface DiscussableRecordType {
  readonly recordType: ChatRecordType;
  /**
   * The table class of the records (ADR-0005 Amendment 2), which is that of their shared thread.
   * Only workspace records have thread tables so far.
   */
  readonly recordClass: 'WSH';
  /**
   * Whether the viewer sees the record now, exactly as the record's own read would answer. Asked
   * inside the viewer's own transaction, on every request of a thread.
   */
  readonly canView: (
    tx: TenantTransaction,
    viewer: RecordViewer,
    recordId: string,
  ) => Promise<boolean>;
  /**
   * Who raised the record, who hears of what is written on it without having written there.
   * Undefined where there is no such record.
   */
  readonly raisedBy: (
    tx: TenantTransaction,
    recordId: string,
  ) => Promise<{ readonly userId: string; readonly organisationId: string } | undefined>;
}

@Injectable()
export class DiscussableRecords {
  private readonly entries = new Map<ChatRecordType, DiscussableRecordType>();

  register(entry: DiscussableRecordType): void {
    if (this.entries.has(entry.recordType)) {
      throw new Error(`Record type "${entry.recordType}" already has threads.`);
    }
    this.entries.set(entry.recordType, entry);
  }

  get(recordType: ChatRecordType): DiscussableRecordType | undefined {
    return this.entries.get(recordType);
  }
}
