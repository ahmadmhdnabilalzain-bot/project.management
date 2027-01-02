/**
 * A company's own material submittals, for a module that gates on their approval without owning
 * them. Document control provides the answer. Where nobody does, no material is approved, so a
 * gate built on this stays closed.
 */
import { Module } from '@nestjs/common';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface MaterialOwner {
  readonly projectId: string;
  readonly ownerOrgId: string;
}

export interface MaterialSubmittalSource {
  /**
   * Of `ids`, those that are a material submittal of the owner, each with whether it is approved
   * now. Nothing is said about the others.
   */
  own(
    tx: TenantTransaction,
    owner: MaterialOwner,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, boolean>>;
}

export class MaterialSubmittals implements MaterialSubmittalSource {
  private source: MaterialSubmittalSource | undefined;

  provide(source: MaterialSubmittalSource): void {
    if (this.source !== undefined) throw new Error('Material submittals already have a source.');
    this.source = source;
  }

  async own(
    tx: TenantTransaction,
    owner: MaterialOwner,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, boolean>> {
    if (this.source === undefined || ids.length === 0) return new Map();
    return this.source.own(tx, owner, ids);
  }
}

/** One for the application: document control provides, and the modules that gate ask. */
@Module({
  providers: [{ provide: MaterialSubmittals, useFactory: () => new MaterialSubmittals() }],
  exports: [MaterialSubmittals],
})
export class MaterialSubmittalsModule {}
