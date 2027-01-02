import { randomUUID } from 'node:crypto';
import type { BusinessCalendar } from './calendar.js';
import type { Duration, StepDefinition, WorkflowDefinition } from './definition.js';
import { decideStep, type DecideInput } from './decide.js';
import { startWorkflow, type StartInput } from './start.js';
import type { Candidate, EngineDeps, Transition, WorkflowState } from './state.js';

/** Test doubles for the pure core. Every day is a working day, so a duration is plain elapsed time. */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A person acting for an organisation; `org-a` is the one `start` submits for. */
export const by = (userId: string, organisationId = 'org-a') => ({ userId, organisationId });

export const everyDayCalendar: BusinessCalendar = {
  endOfWorkingDayFrom: (moment) => moment,
  businessTimeBetween: (from, to) => Math.max(0, to.getTime() - from.getTime()),
  addBusinessMs: (start, ms) => new Date(start.getTime() + ms),
  dueAfterBusinessMs: (start, ms) => new Date(start.getTime() + ms),
  addBusinessTime(start: Date, duration: Duration): Date {
    const unit = duration.unit === 'hours' ? HOUR_MS : DAY_MS;
    return new Date(start.getTime() + duration.amount * unit);
  },
};

export const person = (name: string, organisation = 'org-a'): Candidate => ({
  userId: name,
  organisationId: organisation,
});

export interface TestDepsOptions {
  readonly now?: Date;
  /** Candidates per step key. A step not listed gets `reviewer`. */
  readonly candidates?: Readonly<Record<string, readonly string[]>>;
  readonly calendar?: BusinessCalendar;
}

export const T0 = new Date('2026-12-07T08:00:00.000Z');

export function makeDeps(options: TestDepsOptions = {}): EngineDeps {
  const table = options.candidates ?? {};
  return {
    now: options.now ?? T0,
    calendar: options.calendar ?? everyDayCalendar,
    newId: () => randomUUID(),
    // Signature proof is the verifier port's job (service tests); the core's rules are tested with it passing.
    verifySignature: () => Promise.resolve(),
    resolveCandidates: (step: StepDefinition) =>
      Promise.resolve((table[step.key] ?? ['reviewer']).map((name) => person(name))),
  };
}

export const startInput = (overrides: Partial<StartInput> = {}): StartInput => ({
  id: randomUUID(),
  tenantId: 'tenant-1',
  projectId: 'project-1',
  recordType: 'submittal',
  recordId: randomUUID(),
  templateKey: '02.submittal_review',
  templateVersion: 1,
  submitterId: 'author',
  submitterOrganisationId: 'org-a',
  factsPublic: {},
  ...overrides,
});

export async function start(
  definition: WorkflowDefinition,
  options: TestDepsOptions & { readonly input?: Partial<StartInput> } = {},
): Promise<Transition> {
  return startWorkflow(startInput(options.input), definition, makeDeps(options));
}

export function stepOf(state: WorkflowState, key: string): WorkflowState['steps'][number] {
  const found = state.steps.find((step) => step.key === key);
  if (found === undefined) {
    throw new Error(`No step ${key} in the test state.`);
  }
  return found;
}

/** Decides a step by key as `actor`, defaulting to `reviewer` approving. */
export async function decide(
  state: WorkflowState,
  definition: WorkflowDefinition,
  key: string,
  input: Partial<Omit<DecideInput, 'stepId'>> = {},
  options: TestDepsOptions = {},
): Promise<Transition> {
  return decideStep(
    state,
    definition,
    {
      stepId: stepOf(state, key).id,
      actorId: 'reviewer',
      actorOrganisationId: 'org-a',
      outcome: 'approved',
      // Given with every outcome, so a test of another rule need not say why.
      comment: 'As noted.',
      ...input,
    },
    makeDeps(options),
  );
}

export const statusOf = (state: WorkflowState): Record<string, string> =>
  Object.fromEntries(state.steps.map((step) => [step.key, step.status]));
