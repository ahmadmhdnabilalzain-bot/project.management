/**
 * The approved materials a record may name. The module that knows them registers itself here, so
 * that a module that only names one needs no other: with none registered there is nothing to name.
 */
import { Module } from '@nestjs/common';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface NamedMaterial {
  readonly id: string;
  readonly ref: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
}

export interface ApprovedMaterialSource {
  /** What this person may pick, narrowed by their rights. */
  pickable(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
  ): Promise<readonly NamedMaterial[]>;
  /** One that a record already names, or `null` for a reader who may neither view nor pick it. */
  named(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    id: string,
  ): Promise<NamedMaterial | null>;
}

export class ApprovedMaterialRegistry implements ApprovedMaterialSource {
  private source: ApprovedMaterialSource | undefined;

  register(source: ApprovedMaterialSource): void {
    if (this.source !== undefined) {
      throw new Error('A source of approved materials is already registered.');
    }
    this.source = source;
  }

  async pickable(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
  ): Promise<readonly NamedMaterial[]> {
    return (await this.source?.pickable(tx, principal, projectId)) ?? [];
  }

  async named(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    id: string,
  ): Promise<NamedMaterial | null> {
    return (await this.source?.named(tx, principal, projectId, id)) ?? null;
  }
}

@Module({
  providers: [
    { provide: ApprovedMaterialRegistry, useFactory: () => new ApprovedMaterialRegistry() },
  ],
  exports: [ApprovedMaterialRegistry],
})
export class ApprovedMaterialsModule {}
