/**
 * The lines of a company's own deliveries, for a module that counts what arrived without keeping a
 * second record of it. The delivery log provides the answer. Where nobody does, nothing arrived.
 */
import { Module } from '@nestjs/common';
import type { DeliveryLineState } from '@pm/contracts';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface DeliveredLine {
  readonly id: string;
  /** The delivery's own number. */
  readonly deliveryRef: string;
  readonly uom: string;
  /** `null` until the delivery is received. */
  readonly receivedQty: number | null;
  readonly state: DeliveryLineState;
}

export interface DeliveredLineSource {
  /** Of `ids`, the lines of deliveries the owner recorded. Nothing is said about the others. */
  own(
    tx: TenantTransaction,
    owner: { readonly projectId: string; readonly ownerOrgId: string },
    ids: readonly string[],
  ): Promise<readonly DeliveredLine[]>;
}

export class DeliveredLines implements DeliveredLineSource {
  private source: DeliveredLineSource | undefined;

  provide(source: DeliveredLineSource): void {
    if (this.source !== undefined) throw new Error('Delivered lines already have a source.');
    this.source = source;
  }

  async own(
    tx: TenantTransaction,
    owner: { readonly projectId: string; readonly ownerOrgId: string },
    ids: readonly string[],
  ): Promise<readonly DeliveredLine[]> {
    if (this.source === undefined || ids.length === 0) return [];
    return this.source.own(tx, owner, ids);
  }
}

/** One for the application: the delivery log provides, and the modules that count ask. */
@Module({
  providers: [{ provide: DeliveredLines, useFactory: () => new DeliveredLines() }],
  exports: [DeliveredLines],
})
export class DeliveredLinesModule {}
