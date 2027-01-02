/**
 * Reads the project's records into the meter (`domain/meter.ts`) and names what blocks. Nothing is
 * stored: the answer is worked out in the caller's transaction, from what it may see.
 */
import { HANDOVER_BLOCKING_MAX, type HandoverBlocking, type HandoverMeter } from '@pm/contracts';
import { isNull } from 'drizzle-orm';
import type {
  AuthorityOutputs,
  AuthorityOutputsReading,
} from '../../platform/authority-outputs/authority-outputs.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import * as repository from './closeout-item.repository.js';
import type { StoredItem } from './closeout-item.repository.js';
import {
  ATTESTATION_OF,
  type Attestation,
  measure,
  type Meter,
  type MeterComponent,
} from './domain/meter.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import type { HandoverSettingsService } from './handover-settings.service.js';
import { ProjectCompanies } from './handover.parties.js';
import { handoverAttestation } from './persistence/schema.js';

export interface HandoverMeterDependencies {
  readonly access: Pick<HandoverAccess, 'require'>;
  readonly settings: Pick<HandoverSettingsService, 'get'>;
  readonly authority: Pick<AuthorityOutputs, 'read'>;
}

const MET: readonly string[] = ['accepted', 'waived'];

function standingItem(item: StoredItem, companies: ProjectCompanies): HandoverBlocking {
  const reviewing = item.status === 'in_review';
  const holder = reviewing ? item.reviewerOrgId : item.ownerOrgId;
  return {
    component: 'package',
    kind: 'closeout_item',
    recordId: item.id,
    attestation: null,
    ref: item.ref,
    titleEn: item.titleEn,
    titleAr: item.titleAr,
    state: item.status,
    heldByRole: holder === null ? 'unassigned' : reviewing ? 'reviewer' : 'provider',
    heldBy: holder === null ? null : companies.named(holder),
    dueOn: item.dueOn,
  };
}

const owedAttestation = (component: MeterComponent): HandoverBlocking => ({
  component,
  kind: 'attestation',
  recordId: null,
  attestation: ATTESTATION_OF[component],
  ref: null,
  titleEn: null,
  titleAr: null,
  state: 'owed',
  heldByRole: 'employer',
  heldBy: null,
  dueOn: null,
});

const unmetOutputs = (
  reading: AuthorityOutputsReading,
  companies: ProjectCompanies,
): HandoverBlocking[] =>
  reading.unmet.map((output) => ({
    component: 'authority',
    kind: 'requirement',
    recordId: output.requirementId,
    attestation: null,
    ref: output.ref,
    titleEn: output.titleEn,
    titleAr: output.titleAr,
    state: output.state,
    heldByRole: output.obtainerOrgId === null ? 'unassigned' : 'provider',
    heldBy: output.obtainerOrgId === null ? null : companies.named(output.obtainerOrgId),
    dueOn: null,
  }));

/** The synthetic unit of a component blocks when its warning says it still waits. */
const OWED: Partial<Record<Meter['warnings'][number], MeterComponent>> = {
  authority_outputs_unverified: 'authority',
  package_empty: 'package',
  quality_records_unkept: 'quality',
};

export class HandoverMeterService {
  constructor(private readonly deps: HandoverMeterDependencies) {}

  async read(tx: TenantTransaction, caller: HandoverCaller): Promise<HandoverMeter> {
    await this.deps.access.require(tx, caller, 'toc:view');
    const required = await repository.requiredItems(tx);
    const authority = await this.deps.authority.read(tx, caller.projectId);
    const settings = await this.deps.settings.get(tx, caller);
    const meter = measure(
      {
        authority,
        package: {
          met: required.filter((item) => MET.includes(item.status)).length,
          total: required.length,
          waived: required.filter((item) => item.status === 'waived').length,
        },
        // The quality module keeps no hold point or critical snag yet.
        quality: { kept: false },
        attested: await this.standing(tx),
      },
      {
        authority: settings.weightAuthorityBps,
        package: settings.weightPackageBps,
        quality: settings.weightQualityBps,
      },
    );
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    const blocking = [
      ...unmetOutputs(authority, companies),
      ...required
        .filter((item) => !MET.includes(item.status))
        .map((item) => standingItem(item, companies)),
      ...meter.warnings.flatMap((warning) => {
        const component = OWED[warning];
        return component === undefined ? [] : [owedAttestation(component)];
      }),
    ];
    return {
      readinessBp: meter.readinessBp,
      blockingCount: meter.blockingCount,
      waivedUnits: meter.waivedUnits,
      state: meter.state,
      components: meter.components,
      warnings: [...meter.warnings],
      blocking: blocking.slice(0, HANDOVER_BLOCKING_MAX),
      truncated: blocking.length > HANDOVER_BLOCKING_MAX,
    };
  }

  private async standing(tx: TenantTransaction): Promise<ReadonlySet<Attestation>> {
    const rows = await tx
      .select({ kind: handoverAttestation.kind })
      .from(handoverAttestation)
      .where(isNull(handoverAttestation.revokedAt));
    return new Set(rows.map((row) => row.kind as Attestation));
  }
}
