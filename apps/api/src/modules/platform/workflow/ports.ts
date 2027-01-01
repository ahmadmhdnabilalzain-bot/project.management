import type { Permission, Principal, ResourceContext } from '@pm/policy';
import type { WorkflowRecordClass, ReviewDrafts, WorkflowDecisionOutcome } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  AssigneeContext,
  Scalar,
  Candidate,
  DecisionState,
  SignatureCheck,
  StepState,
  StepDefinition,
  WorkflowState,
} from './domain/index.js';

/** A record the engine runs on: its module's type code and its id. */
export interface RecordRef {
  readonly type: string;
  readonly id: string;
}

/** Who is acting. The engine takes this from the verified session, never from request input. */
export interface ActorContext {
  readonly userId: string;
  readonly organisationId: string;
  /** The caller's participant on the project, which is the CON read right and the timer scope. */
  readonly participantId: string;
}

/** The class of a record decides which table family holds its instance (ADR-0014 D9, R9). */
export interface RecordClassification {
  readonly recordClass: WorkflowRecordClass;
  /** Required for CON and forbidden otherwise. */
  readonly contractId: string | null;
}

export interface ClosedEvent {
  readonly record: RecordRef;
  readonly instanceId: string;
  readonly outcome: NonNullable<WorkflowState['closeOutcome']>;
  readonly decisiveOutcome: WorkflowState['decisiveOutcome'];
  readonly cycle: number;
  readonly closedBy: 'user' | 'system';
}

/** A parallel group, as its module sees it (ADR-0014 ER-7). */
export interface GroupProgress {
  readonly key: string;
  /** Every member step of this cycle, in the template's order. */
  readonly steps: readonly StepState[];
  /** The worst decision so far by the group's ranking, or null before the first decision. */
  readonly result: string | null;
}

/**
 * Who caused a transition. A hook runs in the transaction of that cause: a person's own request
 * scope, or, for a timer and a system withdrawal, the scope the system bound. `organisationId` of a
 * system cause is only whose scope that is: a hook must never take it for the reviewer, who is
 * among `step.candidates`.
 */
export type HookCause =
  | {
      readonly kind: 'person';
      readonly userId: string;
      readonly organisationId: string;
      /** The date the decision names for sending the record again, if it names one. */
      readonly resubmissionDueOn?: string | undefined;
    }
  | { readonly kind: 'system'; readonly scopedOrganisationId: string };

/**
 * What a step hook may read (ADR-0014 D1, ER-6). Read only: the engine refuses a call made from a
 * hook.
 */
export interface StepHookContext {
  readonly record: RecordRef;
  readonly instanceId: string;
  readonly cycle: number;
  readonly step: StepState;
  /** The decisions of this cycle, oldest first. */
  readonly decisions: readonly DecisionState[];
  /** Null for a step that is not in a parallel group. */
  readonly group: GroupProgress | null;
  readonly cause: HookCause;
}

export interface StepCancelledContext extends StepHookContext {
  /** False for an unassignable step, which never opened and has no grant. */
  readonly opened: boolean;
}

/** What a person's decision request says it was shown of the unfinished work it will close. */
export interface DraftsSeenContext {
  readonly record: RecordRef;
  readonly stepId: string;
  /** Undefined when the request names none. */
  readonly seen: ReviewDrafts | undefined;
}

/** A cycle ended in a return: the record waits for its author. */
export interface DecisionTerms {
  readonly instanceId: string;
  readonly cycle: number;
  readonly stepKey: string;
  readonly outcome: WorkflowDecisionOutcome;
  readonly resubmissionDueOn: string | undefined;
}

export interface ReturnedEvent {
  readonly record: RecordRef;
  readonly instanceId: string;
  readonly cycle: number;
  readonly outcome: 'revise_and_resubmit' | 'rejected';
  readonly decisions: readonly DecisionState[];
}

/** A second workflow a record asks for when its first one closes (ER-10, for example handover after the last sign-off). */
export interface FollowOn {
  readonly templateKey: string;
  readonly recordRef: RecordRef;
  readonly factsPublic: Readonly<Record<string, Scalar>>;
}

/** What `onClosed` may return. Designed now so `followOn` is not a breaking change later. */
export interface ClosedResult {
  readonly followOn?: FollowOn;
}

/**
 * What the policy needs to know about a record. `confidential` is required, so that a module cannot
 * forget that only the people on `accessList` may see, and so decide, a confidential record.
 */
export type RecordPolicyAttributes = Required<Pick<ResourceContext, 'confidential'>> &
  Partial<Pick<ResourceContext, 'accessList' | 'ownerOrgId' | 'discipline' | 'locationPath'>>;

/**
 * What a record module (the first is document control, spec 02) gives the engine. One port per
 * record type, registered with the `ModuleRegistry`. The engine never reads a module's tables.
 */
export interface WorkflowModulePort {
  /**
   * Takes the record's own row lock. The FIRST lock of every path (ADR-0014 D8), so a decision,
   * a recall and a resubmission on one record queue here before any workflow row is touched.
   * Must throw NOT_FOUND for a record the caller cannot see.
   */
  lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void>;
  /** The record's class and, for a commercial record, its contract. Read through the caller's RLS. */
  classify(tx: TenantTransaction, record: RecordRef): Promise<RecordClassification>;
  /** Fails with NOT_FOUND (not FORBIDDEN) when the caller may not read the record. */
  assertCanRead(tx: TenantTransaction, record: RecordRef, actor: ActorContext): Promise<void>;
  /** The record's attributes the policy reads to authorise a decision. */
  policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes>;
  /*
   * The hooks below are optional: a module implements the ones it needs. They run like `onClosed`,
   * in the same transaction while the instance row is locked, so a throw rolls everything back.
   * A handler must be idempotent, short and bounded (no outbound calls, no file work) and must not
   * call the engine's write API. Every step `onStepOpened` was called for is followed by exactly one
   * `onStepDecided` or `onStepCancelled` (property P-15). A reassignment calls `onStepOpened`
   * again for the same step, with its new candidates.
   */
  onStepOpened?(tx: TenantTransaction, context: StepHookContext): Promise<void>;
  onStepDecided?(tx: TenantTransaction, context: StepHookContext): Promise<void>;
  /**
   * Asked under the engine's locks before a person's decision is signed or recorded. Throws when
   * the decision would close drafts its maker did not see.
   */
  assertDraftsSeen?(tx: TenantTransaction, context: DraftsSeenContext): Promise<void>;
  /** A recall, a withdrawal or a group already decided: revoke what `onStepOpened` granted. */
  onStepCancelled?(tx: TenantTransaction, context: StepCancelledContext): Promise<void>;
  /** Nobody may take the step, so it did not open and no grant exists for it. */
  onUnassignable?(tx: TenantTransaction, context: StepHookContext): Promise<void>;
  onReturned?(tx: TenantTransaction, event: ReturnedEvent): Promise<void>;
  /**
   * What a person's decision fixes on the record besides its outcome, in the decision's
   * transaction and after it. A module without it takes no date with a decision.
   */
  recordTerms?(tx: TenantTransaction, terms: DecisionTerms): Promise<void>;
  /**
   * The date a decision that names none fixes, asked once before it is made: the hooks and
   * `recordTerms` are then told the same one.
   */
  proposeResubmissionDate?(
    tx: TenantTransaction,
    decision: { readonly stepKey: string; readonly outcome: string },
  ): Promise<string | undefined>;
  /**
   * Runs in the SAME transaction when the instance closes, so the record's own status and the
   * workflow close together or not at all. A throw rolls back the whole decision.
   * It may return a `followOn` (ER-10). Slice 1 does not start it: a returned `followOn` is refused
   * loudly (the decision rolls back) so no module can believe it was honoured.
   */
  onClosed(tx: TenantTransaction, event: ClosedEvent): Promise<ClosedResult | undefined>;
  /** The module's rule for moving a due date later. A record type without it keeps its dates. */
  redating?: StepRedating;
}

export interface RedatedStep {
  readonly key: string;
  readonly projectId: string;
  /** The one company the step is for. */
  readonly organisationId: string;
}

export interface StepRedating {
  /**
   * Throws 403 where this person may not move the date of this step. Returns the permission they
   * do it under, so that the project stage can refuse it too.
   */
  assertMayRedate(
    tx: TenantTransaction,
    record: RecordRef,
    step: RedatedStep,
    principal: Principal,
  ): Promise<Permission>;
  /**
   * Refuses the date where the record's rules do (a day off, too far ahead), and keeps the change
   * on the record. Runs in the transaction that moves the date.
   */
  recordRedate(
    tx: TenantTransaction,
    change: {
      readonly record: RecordRef;
      readonly actor: ActorContext;
      readonly instanceId: string;
      readonly stepId: string;
      readonly dueOn: string;
      readonly reason: string;
    },
  ): Promise<void>;
}

export interface ModuleRegistry {
  /** Throws when no module is registered for the record type: an unknown record type cannot be submitted. */
  forRecordType(recordType: string): WorkflowModulePort;
}

/** Who may act on a step. Resolved when the step opens (ADR-0014 D2). */
export interface AssigneeResolver {
  resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]>;
  /**
   * The company a step is for, also when nobody there holds its role. A module whose steps can
   * stay `unassignable` implements it: without it such a step can be reassigned only by the host's
   * administrator, because the company's own people cannot be told apart.
   */
  organisationOf?(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<string | null>;
}

/**
 * Proves that a signature event may sign this decision (U-14, ADR-0014 D6). The signature
 * service implements it: the event must exist and be visible to the actor (a missing or hidden
 * one is `REFERENCE_INVALID`, 422), belong to the acting user, name this step and cycle, be
 * recent, and not be used by another decision. The engine also holds a unique index on
 * `signature_event_id` per decision table, so a replay is refused even if the verifier is lax.
 */
export interface SignatureVerifier {
  verify(tx: TenantTransaction, check: SignatureCheck): Promise<void>;
}
