import { WORKFLOW_DECISION_OUTCOMES } from '@pm/contracts';
import { z } from 'zod';
import { conditionSchema } from './conditions.js';

/**
 * The shape of a workflow template version's `definition` (ADR-0014 D2). A published version is
 * immutable; `validate-definition.ts` runs the rules a schema cannot express.
 */

export const STEP_KEY = /^[a-z][A-Za-z0-9]{0,39}$/;
const PERMISSION = /^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/;
const ROLE = /^[a-z][a-z0-9_]*$/;

export const stepKeySchema = z.string().regex(STEP_KEY);
export const permissionSchema = z.string().regex(PERMISSION);

export const durationSchema = z.strictObject({
  unit: z.enum(['working_days', 'calendar_days', 'hours']),
  amount: z.number().int().min(1).max(365),
});
export type Duration = z.infer<typeof durationSchema>;

const outcomeEntrySchema = z.union([
  z.enum(WORKFLOW_DECISION_OUTCOMES),
  z.strictObject({ outcome: z.enum(WORKFLOW_DECISION_OUTCOMES), permission: permissionSchema }),
]);

export const assigneeRuleSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('user'), userId: z.uuid() }),
  z.strictObject({
    kind: z.literal('role'),
    role: z.string().regex(ROLE),
    partyType: z.string().regex(ROLE).optional(),
  }),
  z.strictObject({
    kind: z.literal('rule'),
    role: z.string().regex(ROLE),
    attribute: z.string().regex(/^[a-z][A-Za-z0-9]*$/),
    /** A fact path (`facts.discipline`) or a literal code. */
    equals: z.string().max(64),
  }),
]);

const slaSchema = z.strictObject({
  due: durationSchema,
  /** The due moment is the end of its day in the UAE, moved on past weekends and holidays. */
  dueOnWorkingDay: z.boolean().optional(),
  /** Each reminder fires when this share of the time to the due moment has passed. */
  reminders: z
    .array(z.strictObject({ fraction: z.number().gt(0).lt(1) }))
    .max(5)
    .default([]),
  /** Escalation levels, each a further delay after the breach. Escalation never approves and never changes the assignee. */
  escalation: z
    .array(z.strictObject({ role: z.string().regex(ROLE), after: durationSchema }))
    .max(5)
    .default([]),
  /** Where the step allows a system `deemed_accepted`, how long after the due moment it happens. */
  deemedAfter: durationSchema.optional(),
  /**
   * What stops the clock until the submitter answers (ADR-0014 D3). Only a question keeps the
   * step open, so no outcome that ends the cycle can be named here.
   */
  pauseOn: z.array(z.literal('request_clarification')).max(1).optional(),
});
export type SlaDefinition = z.infer<typeof slaSchema>;

export const stepSchema = z.strictObject({
  key: stepKeySchema,
  label: z.strictObject({ en: z.string().min(1).max(120), ar: z.string().max(120).optional() }),
  /** The default `resource:action` an actor needs. Each permission must exist in the catalogue (spec 01 R-34). */
  permission: permissionSchema,
  outcomes: z.array(outcomeEntrySchema).min(1).max(5),
  assigneeRule: assigneeRuleSchema,
  when: conditionSchema.optional(),
  constraints: z.strictObject({ actorNot: z.array(z.string().max(60)).max(8) }).optional(),
  distinctActors: z.boolean().default(true),
  sla: slaSchema.optional(),
  /** An assignee may put a question to the submitter, `max` times in a cycle. */
  clarification: z.strictObject({ max: z.number().int().min(1).max(5).default(1) }).optional(),
  signatureRequired: z.boolean().default(false),
  /** The weakest sign-in that may sign this step. Without it a signature needs `pm-mfa`. */
  signatureMinAcr: z.enum(['pm-password', 'pm-mfa']).optional(),
  stepUp: z.boolean().default(false),
  allowDeemed: z.boolean().default(false),
});
export type StepDefinition = z.infer<typeof stepSchema>;

export const groupSchema = z.strictObject({
  key: stepKeySchema,
  join: z.union([
    z.literal('all'),
    z.literal('any'),
    z.strictObject({ nOfM: z.number().int().min(1).max(10) }),
  ]),
  steps: z.array(stepSchema).min(2).max(10),
  /** Worst first. Decides a group's result when several steps decide differently. */
  outcomeRank: z.array(z.enum([...WORKFLOW_DECISION_OUTCOMES, 'deemed_accepted'])).optional(),
});
export type GroupDefinition = z.infer<typeof groupSchema>;

export const stageSchema = z.union([
  z.strictObject({ step: stepSchema }),
  z.strictObject({ group: groupSchema }),
]);
export type StageDefinition = z.infer<typeof stageSchema>;

export const definitionSchema = z.strictObject({
  /** For a chain the product publishes: it replaces a published one only with a higher number. */
  revision: z.int().positive().optional(),
  calendarRef: z.string().max(64).optional(),
  /** Where deemed acceptance comes from: the template itself, or the contract (the module then passes a clause reference). */
  deemedBasis: z.enum(['template', 'contract']).optional(),
  /** Declared money-bearing fact keys. A condition may read them only through `commercial.*` against `threshold.*`. */
  commercialFacts: z
    .array(z.string().regex(/^[a-z][A-Za-z0-9]*$/))
    .max(20)
    .default([]),
  /** A financial template never allows a deemed outcome. */
  financial: z.boolean().default(false),
  stages: z.array(stageSchema).min(1).max(30),
});
export type WorkflowDefinition = z.infer<typeof definitionSchema>;

/** The default order for a group's result when the template gives none: worst first. */
export const DEFAULT_OUTCOME_RANK = [
  'rejected',
  'revise_and_resubmit',
  'approved_with_comments',
  'approved',
  'deemed_accepted',
  'for_information',
] as const;

export interface FlatStep {
  readonly step: StepDefinition;
  readonly stageIndex: number;
  readonly group: GroupDefinition | null;
}

/** Every step of a definition in stage order, with the stage it sits in. */
export function flattenSteps(definition: WorkflowDefinition): readonly FlatStep[] {
  return definition.stages.flatMap((stage, stageIndex): readonly FlatStep[] =>
    'step' in stage
      ? [{ step: stage.step, stageIndex, group: null }]
      : stage.group.steps.map((step) => ({ step, stageIndex, group: stage.group })),
  );
}

const ACTOR_NOT_STEP = /^step:([a-z][A-Za-z0-9]*)\.actor$/;

/**
 * A maker-checker reference can take effect only if it names `instance.submitter` or a step of an
 * EARLIER stage: the same step, a later one or a sibling in a parallel group has no decider yet when
 * this step's assignees are chosen. Templates and a module's extra constraints share this rule.
 */
export function isUsableActorRef(
  ref: string,
  constrained: FlatStep,
  flat: readonly FlatStep[],
): boolean {
  if (ref === 'instance.submitter') {
    return true;
  }
  const key = ACTOR_NOT_STEP.exec(ref)?.[1];
  return flat.some((other) => other.step.key === key && other.stageIndex < constrained.stageIndex);
}

/**
 * Whether somebody could record at least one outcome the step offers. Asked of a step narrowed to
 * one outcome, it is whether they could record that one (the ceiling of what they may lend).
 */
export const recordsAnOutcome = (
  step: StepDefinition,
  may: (permission: string) => boolean,
): boolean => [...stepOutcomePermissions(step).values()].some(may);

/** The outcomes a step allows, with the permission each needs (the step's own when an outcome names none). */
export function stepOutcomePermissions(step: StepDefinition): ReadonlyMap<string, string> {
  return new Map(
    step.outcomes.map((entry) =>
      typeof entry === 'string'
        ? ([entry, step.permission] as const)
        : ([entry.outcome, entry.permission] as const),
    ),
  );
}
