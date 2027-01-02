/**
 * The material inspections a record may name, and word of their decisions. The module that runs
 * inspections registers itself as the source, and whoever acts on a decision as a listener, so
 * that neither needs the other.
 */
import type { LineInspectionResult } from '@pm/contracts';
import { Module } from '@nestjs/common';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface MaterialInspectionFact {
  readonly id: string;
  readonly ref: string | null;
  readonly ownerOrgId: string;
  readonly materialSubmittalId: string | null;
  readonly quantity: number;
  readonly uom: string;
  readonly result: LineInspectionResult;
}

export interface MaterialInspectionSource {
  find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<MaterialInspectionFact | null>;
  /** Every material inspection this company requested on the project. */
  ofCompany(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<readonly MaterialInspectionFact[]>;
}

export interface MaterialDecision {
  readonly tenantId: string;
  readonly projectId: string;
  readonly inspectionId: string;
  readonly approved: boolean;
  readonly actor: { readonly userId: string; readonly organisationId: string };
}

/** Runs in the decision's own transaction: what follows is written with it, or nothing is. */
export type MaterialDecisionListener = (
  tx: TenantTransaction,
  decision: MaterialDecision,
) => Promise<void>;

export class MaterialInspectionRegistry implements MaterialInspectionSource {
  private source: MaterialInspectionSource | undefined;
  private readonly listeners: MaterialDecisionListener[] = [];

  register(source: MaterialInspectionSource): void {
    if (this.source !== undefined) {
      throw new Error('A source of material inspections is already registered.');
    }
    this.source = source;
  }

  onDecision(listener: MaterialDecisionListener): void {
    this.listeners.push(listener);
  }

  async decided(tx: TenantTransaction, decision: MaterialDecision): Promise<void> {
    for (const listener of this.listeners) await listener(tx, decision);
  }

  async find(tx: TenantTransaction, projectId: string, id: string) {
    return (await this.source?.find(tx, projectId, id)) ?? null;
  }

  async ofCompany(tx: TenantTransaction, projectId: string, organisationId: string) {
    return (await this.source?.ofCompany(tx, projectId, organisationId)) ?? [];
  }
}

@Module({
  providers: [
    { provide: MaterialInspectionRegistry, useFactory: () => new MaterialInspectionRegistry() },
  ],
  exports: [MaterialInspectionRegistry],
})
export class MaterialInspectionsModule {}
