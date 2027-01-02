/**
 * A recurring job (RULINGS §15): the owning module declares it in a `*.job.ts` file next to the
 * service it runs, and lists it in `registered-jobs.ts`. The worker's scheduler runs it once per
 * interval however many workers there are.
 */
import type { KeyPort } from '../crypto/key-port.js';
import type { ProductModuleId } from '@pm/contracts';
import type pg from 'pg';
import type { VirusScanner } from '../../modules/attachments/scan/virus-scanner.js';
import type { WorkflowRegistry } from '../../modules/platform/workflow/workflow-registry.js';
import type { ObjectStorage } from '../storage/index.js';
import type { AuditAnchorStore } from '../audit/audit-anchor-store.js';
import type { Database } from '../database/database.js';
import type { EventLogger } from '../events/observability/ports.js';
import { recordJobName } from './job-names.js';

/** `module.kebab-name`: unique and stable. It names the queue, the cursor and the metric label. */
export const JOB_NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*(\.[a-z][a-z0-9]*(-[a-z0-9]+)*)+$/;

/** What `ATTACHMENT_ORPHAN_SWEEP` may say. */
export const SWEEP_MODES = ['delete', 'dry-run', 'off'] as const;
export type SweepMode = (typeof SWEEP_MODES)[number];

/** What firing workflow timers needs beyond the worker's own login, or why it cannot. */
export type TimerResources =
  | {
      /** Connects as `pm_timer`: it lists due timers and can do nothing else. */
      readonly pool: pg.Pool;
      /** The same record modules as the API's, so a timer can call their hooks. */
      readonly registry: WorkflowRegistry;
      /** `WORKFLOW_DEEMED_WITHHOLD_BEFORE`, when a restore set it. */
      readonly deemedWithheldBefore?: Date;
    }
  | { readonly unavailable: string };

/** What verifying a hash chain needs beyond the worker's own login, or why it cannot. */
export type AuditResources =
  | {
      /** Connects as `pm_auditor`: it reads what is verified and writes nothing. */
      readonly database: Database;
      /** `null` without an anchor bucket: the chain is verified and its head not anchored. */
      readonly anchors: AuditAnchorStore | null;
    }
  | { readonly unavailable: string };

/** What scanning a waiting file needs. */
export interface ScanResources {
  readonly scanner: VirusScanner;
  /** Reads files with the identity that may, and removes a refused one with the sweep's. */
  readonly storage: Pick<ObjectStorage, 'delete'>;
  readonly maxAttempts: number;
  /** A drawing file that turns clean here is converted to PDF. */
  readonly drawingConversion: boolean;
}

/** What the worker process offers to a job. */
export interface JobResources {
  readonly database: Database;
  /** `null` when no object storage is configured (only possible in the `local` profile). */
  readonly storage: ObjectStorage | null;
  readonly orphanSweep: SweepMode;
  /** For the rescan; left out when there is no scanner or nothing may read the files. */
  readonly scan?: ScanResources;
  /** The `pm_timer` login: only for a job that declares `usesTimerLogin`. */
  readonly timers?: TimerResources;
  /** The `pm_auditor` login: only for a job that declares `usesAuditLogin`. */
  readonly audit?: AuditResources;
  /** For a job that recomputes keyed seals; `null` while no key provider is configured. */
  readonly keys?: KeyPort | null;
  readonly logger: EventLogger;
}

export interface JobContext {
  /**
   * Aborted when the process is stopping or the run nears its time limit. A job that works in
   * steps stops after the current one and keeps its place in `state`.
   */
  readonly signal: AbortSignal;
  /** One short value kept between runs, shared by every worker. Losing it must be harmless. */
  readonly state: {
    read(): Promise<string | undefined>;
    write(value: string | undefined): Promise<void>;
  };
}

/** Counts that go on the run's one log line. Numbers only, so no content can reach a log. */
export type JobSummary = Readonly<Record<string, number>>;

/**
 * One run. It must be safe to repeat and safe to overlap: a run past its time limit is abandoned,
 * not killed, and another worker may start the next one.
 */
export type JobRun = (context: JobContext) => Promise<JobSummary>;

export type JobPlan = { readonly run: JobRun } | { readonly unavailable: string };

export interface JobSpec {
  readonly name: string;
  /** The product module that owns the work; a switched-off one is not scheduled. */
  readonly module: ProductModuleId;
  readonly everyMs: number;
  readonly timeLimitMs: number;
  /** The jobs that list what is due across companies: workflow timers and claim reminders. */
  readonly usesTimerLogin?: true;
  /** The verifications of the hash chains: audit and chat. */
  readonly usesAuditLogin?: true;
  readonly create: (resources: JobResources) => JobPlan;
}

export type JobDefinition = Readonly<JobSpec> & { readonly kind: 'job' };

export function defineJob(spec: JobSpec): JobDefinition {
  if (!JOB_NAME_PATTERN.test(spec.name)) {
    throw new Error(`Job name "${spec.name}" must look like "module.kebab-name".`);
  }
  for (const value of [spec.everyMs, spec.timeLimitMs]) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error(`Job "${spec.name}" needs a positive interval and time limit.`);
    }
  }
  recordJobName(spec.name);
  return Object.freeze({ ...spec, kind: 'job' as const });
}
