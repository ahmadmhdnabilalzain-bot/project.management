import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';

/** A draft about to be sent: what a module that adds to its kind needs to judge it. */
export interface SampleUnderSubmit {
  readonly projectId: string;
  readonly submittalId: string;
  readonly revisionId: string;
  readonly ownerOrgId: string;
  readonly disciplineCode: string | null;
  /** The roles of the uploaded, named files of the revision. */
  readonly fileRoles: readonly string[];
}

export interface SampleRevisionStarted {
  readonly tenantId: string;
  readonly projectId: string;
  readonly submittalId: string;
  readonly previousRevisionId: string;
  readonly revisionId: string;
  readonly userId: string;
}

/**
 * What the material-samples module adds to a `material_sample` submittal
 * (`docs/design/material-samples.md`, M16). It reads and writes its own tables under the
 * transaction's scope; document control knows nothing of what they hold.
 */
export interface MaterialSamples {
  /** What the sample details still lack, as field names. A throw refuses the submit. */
  missingForSubmit(tx: TenantTransaction, sample: SampleUnderSubmit): Promise<readonly string[]>;

  /** Called when a new revision is opened, so the details are carried over to it. */
  revisionStarted(tx: TenantTransaction, started: SampleRevisionStarted): Promise<void>;

  /**
   * Called in the decision's transaction when a `material_sample` closes with code A or B. A throw
   * rolls the decision back.
   */
  publishApproved(
    tx: TenantTransaction,
    sample: { readonly submittalId: string; readonly instanceId: string; readonly cycle: number },
  ): Promise<void>;

  /**
   * Called in the decision's transaction when a `material_sample` is rejected: an approval given to
   * an earlier revision ends with it. Nothing happens to a sample never approved.
   */
  approvalRejected(
    tx: TenantTransaction,
    rejected: { readonly submittalId: string; readonly userId: string },
  ): Promise<void>;

  /**
   * Of these samples, those whose register entry no longer stands: withdrawn, replaced or ended.
   * The history of their revisions alone would still show an approval.
   */
  endedApprovals(
    tx: TenantTransaction,
    submittalIds: readonly string[],
  ): Promise<ReadonlySet<string>>;
}

/** With the module off, or nothing registered, a sample is an ordinary submittal. */
export const noMaterialSamples: MaterialSamples = {
  missingForSubmit: () => Promise.resolve([]),
  revisionStarted: () => Promise.resolve(),
  publishApproved: () => Promise.resolve(),
  approvalRejected: () => Promise.resolve(),
  endedApprovals: () => Promise.resolve(new Set<string>()),
};

/** Where the samples module plugs itself in; document control never imports it. */
export class MaterialSamplesRegistry implements MaterialSamples {
  private registered: MaterialSamples = noMaterialSamples;

  register(samples: MaterialSamples): void {
    if (this.registered !== noMaterialSamples) {
      throw new Error('Material samples are already registered.');
    }
    this.registered = samples;
  }

  missingForSubmit(tx: TenantTransaction, sample: SampleUnderSubmit): Promise<readonly string[]> {
    return this.registered.missingForSubmit(tx, sample);
  }

  revisionStarted(tx: TenantTransaction, started: SampleRevisionStarted): Promise<void> {
    return this.registered.revisionStarted(tx, started);
  }

  publishApproved(
    tx: TenantTransaction,
    sample: { readonly submittalId: string; readonly instanceId: string; readonly cycle: number },
  ): Promise<void> {
    return this.registered.publishApproved(tx, sample);
  }

  approvalRejected(
    tx: TenantTransaction,
    rejected: { readonly submittalId: string; readonly userId: string },
  ): Promise<void> {
    return this.registered.approvalRejected(tx, rejected);
  }

  endedApprovals(
    tx: TenantTransaction,
    submittalIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    return this.registered.endedApprovals(tx, submittalIds);
  }
}

/** The kind the port speaks for. */
export const SAMPLE_KIND = 'material_sample' satisfies SubmittalKind;

/** What the decision asks of the samples; a test stands in for it under this name. */
export const MATERIAL_SAMPLES = Symbol('MATERIAL_SAMPLES');
