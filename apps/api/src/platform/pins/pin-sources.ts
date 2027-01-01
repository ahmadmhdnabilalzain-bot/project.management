/**
 * The records that can be pinned on a drawing (design `drawing-pins.md`). Each module registers its
 * own at start; the pin register never reads another module's tables.
 */
import { Module } from '@nestjs/common';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface PinViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

export interface PinnedRecord {
  readonly reference: string;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  /** Its pins are left out unless asked for. */
  readonly closed: boolean;
}

export interface PinRecordSource {
  readonly recordType: string;
  /** Of `ids`, the records the viewer may read. Nothing is said about the others. */
  read(
    tx: TenantTransaction,
    viewer: PinViewer,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, PinnedRecord>>;
  /** Whether the viewer's company may place or move the pin of a record it may read. */
  mayPin(tx: TenantTransaction, viewer: PinViewer, id: string): Promise<boolean>;
}

export class PinSources {
  private readonly sources = new Map<string, PinRecordSource>();

  register(source: PinRecordSource): void {
    if (this.sources.has(source.recordType)) {
      throw new Error(`Two pin sources for record type ${source.recordType}.`);
    }
    this.sources.set(source.recordType, source);
  }

  get(recordType: string): PinRecordSource | undefined {
    return this.sources.get(recordType);
  }
}

/** One registry for the application: the module that keeps the pins and those that are pinned. */
@Module({
  providers: [{ provide: PinSources, useFactory: () => new PinSources() }],
  exports: [PinSources],
})
export class PinSourcesModule {}
