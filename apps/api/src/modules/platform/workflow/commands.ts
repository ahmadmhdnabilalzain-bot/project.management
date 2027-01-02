import type { MoneyGuard } from '../../../platform/money-guard/money-guard.service.js';
import type { HookLogger } from './record-hooks.js';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { CommercialInput, ExtraConstraint, Scalar, WorkflowState } from './domain/index.js';
import type { InstanceRepository, LoadedInstance } from './persistence/instance-repository.js';
import type { TemplateRepository } from './persistence/template-repository.js';
import type { WorkItemGateway } from './persistence/work-item-gateway.js';
import type {
  ActorContext,
  AssigneeResolver,
  ModuleRegistry,
  RecordRef,
  SignatureVerifier,
} from './ports.js';
import type { BusinessCalendarSource } from './tenant-business-calendar.js';

/** The commands the engine service accepts and the snapshot it returns (slice 1: no HTTP routes yet). */

export interface SubmitCommand {
  readonly actor: ActorContext;
  readonly record: RecordRef;
  /** The submission runs on its current published version; a revision keeps its predecessor's key. */
  readonly templateKey: string;
  readonly factsPublic: Readonly<Record<string, Scalar>>;
  /** Amounts and thresholds. Accepted only for a record of class CON (R7). */
  readonly commercial?: CommercialInput | undefined;
  readonly extraConstraints?: readonly ExtraConstraint[] | undefined;
  readonly deemedProvision?: boolean | undefined;
  /** The closed instance of this record that the new one follows (a new revision, ER-9). */
  readonly previousInstanceId?: string | undefined;
  /**
   * Who the submission belongs to, when the actor starts it for another (ADR-0014 D1), for example
   * a reassignment that must leave the raising side as submitter. Defaults to the actor.
   */
  readonly submitter?: Pick<ActorContext, 'userId' | 'organisationId'> | undefined;
}

export interface ResubmitCommand {
  readonly actor: ActorContext;
  readonly instanceId: string;
  /** The instance `row_version` the caller last saw (If-Match). */
  readonly expectedRowVersion?: number | undefined;
  readonly factsPublic: Readonly<Record<string, Scalar>>;
  readonly commercial?: CommercialInput | undefined;
  readonly extraConstraints?: readonly ExtraConstraint[] | undefined;
  readonly deemedProvision?: boolean | undefined;
}

export interface DecideCommand {
  readonly actor: ActorContext;
  readonly instanceId: string;
  readonly stepId: string;
  readonly outcome: WorkflowDecisionOutcome;
  readonly signatureEventId?: string | null | undefined;
  /** The step `row_version` the caller last saw (If-Match). */
  readonly expectedStepRowVersion?: number | undefined;
  /** Why. Required by some outcomes; checked by the engine, also for a module's own call. */
  readonly comment?: string | undefined;
  /** Told to the module's hooks, which print it; `recordTerms` checks and stores it. */
  readonly resubmissionDueOn?: string | undefined;
}

export interface ReassignCommand {
  readonly actor: ActorContext;
  readonly instanceId: string;
  readonly stepId: string;
  /** The step `row_version` the caller last saw (If-Match). */
  readonly expectedStepRowVersion?: number | undefined;
  /** Why the step is resolved again. Stored with the step; the audit chain carries its hash. */
  readonly reason: string;
  /** The actor is not of the step's company: answer alike whatever its staff. */
  readonly neutral?: boolean | undefined;
}

export interface ClarificationRequestCommand {
  readonly actor: ActorContext;
  readonly instanceId: string;
  readonly stepId: string;
  readonly expectedStepRowVersion?: number | undefined;
  /** The question. Held with the step; the audit chain carries its hash. */
  readonly comment: string;
}

export interface ClarificationReplyCommand {
  readonly actor: ActorContext;
  readonly instanceId: string;
  readonly stepId: string;
  readonly expectedStepRowVersion?: number | undefined;
  /** The module's record of the answer, which the module has checked the actor may see. */
  readonly replyRef: string;
}

export interface InstanceCommand {
  readonly actor: ActorContext;
  readonly instanceId: string;
  readonly expectedRowVersion?: number | undefined;
}

export interface SystemWithdrawCommand {
  readonly instanceId: string;
  /** One of `WORKFLOW_SYSTEM_WITHDRAW_REASONS`; anything else is `REFERENCE_INVALID`. */
  readonly reasonCode: string;
}

export interface WorkflowSnapshot {
  readonly recordClass: LoadedInstance['key']['recordClass'];
  readonly state: WorkflowState;
}

export type TimerOutcome =
  'fired' | 'not_due' | 'not_pending' | 'no_access' | 'busy' | 'deemed_withheld';

export interface WorkflowEngineOptions {
  /** Where a failed record hook is logged. */
  readonly logger: HookLogger;
  /** Refuses an amount in a comment (conventions section 7.8). */
  readonly moneyGuard: Pick<MoneyGuard, 'check'>;
  readonly instances: InstanceRepository;
  readonly templates: TemplateRepository;
  readonly workItems: WorkItemGateway;
  readonly modules: ModuleRegistry;
  readonly resolver: AssigneeResolver;
  /** Without one, a decision that carries a signature event is refused (fail closed). */
  readonly signatures?: SignatureVerifier;
  readonly calendars: BusinessCalendarSource;
  readonly outbox: Outbox;
  readonly audit: AuditWriter;
  readonly clock?: Clock;
  /**
   * The time a timer is judged and fired at: the database's, as the tick's queue uses, unless a
   * test steps through time.
   */
  readonly timerTime?: (tx: TenantTransaction) => Promise<Date>;
  /** No deemed outcome that fell due before this is granted: the go-live of a restored database. */
  readonly deemedWithheldBefore?: Date | undefined;
  readonly newId?: () => string;
}
