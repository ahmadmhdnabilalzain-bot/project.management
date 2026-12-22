import { WORKFLOW_DECISION_OUTCOMES } from '@pm/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decideStep } from './decide.js';
import type { StageDefinition, StepDefinition, WorkflowDefinition } from './definition.js';
import { WorkflowRuleError } from './errors.js';
import { definition, step } from './fixtures.js';
import { recallWorkflow, withdrawReturned } from './recall.js';
import { resubmitWorkflow, startWorkflow } from './start.js';
import type { Transition, WorkflowState } from './state.js';
import { fireTimer } from './tick.js';
import { everyDayCalendar, makeDeps, startInput, T0, by } from './testing.js';

const USERS = ['u1', 'u2', 'u3', 'u4'] as const;
const SUBMITTER = 'u1';

/** A generated template: stage shapes, outcomes, who may act, and which rules apply. */
const stepArb = (index: number): fc.Arbitrary<StepDefinition> =>
  fc
    .record({
      outcomes: fc.subarray([...WORKFLOW_DECISION_OUTCOMES], { minLength: 1 }),
      noSelf: fc.boolean(),
      signature: fc.boolean(),
      deemed: fc.boolean(),
      timed: fc.boolean(),
    })
    .map(({ outcomes, noSelf, signature, deemed, timed }) =>
      step(`s${String(index)}`, {
        outcomes,
        signatureRequired: signature && !deemed,
        allowDeemed: deemed && !signature && timed,
        ...(noSelf ? { constraints: { actorNot: ['instance.submitter'] } } : {}),
        ...(timed
          ? {
              sla: {
                due: { unit: 'calendar_days' as const, amount: 2 },
                reminders: [{ fraction: 0.5 }],
                escalation: [
                  { role: 'lead', after: { unit: 'calendar_days' as const, amount: 1 } },
                ],
                ...(deemed ? { deemedAfter: { unit: 'calendar_days' as const, amount: 1 } } : {}),
              },
            }
          : {}),
      }),
    );

const stagesArb: fc.Arbitrary<readonly StageDefinition[]> = fc
  .array(fc.constantFrom('single', 'all', 'any', 'two'), { minLength: 1, maxLength: 4 })
  .chain((shapes) => {
    let counter = 0;
    const next = (): number => (counter += 1);
    return fc.tuple(
      ...shapes.map((shape): fc.Arbitrary<StageDefinition> => {
        if (shape === 'single') return stepArb(next()).map((value) => ({ step: value }));
        return fc.tuple(stepArb(next()), stepArb(next()), stepArb(next())).map(([a, b, c]) => ({
          group: {
            key: `g${a.key}`,
            join:
              shape === 'all' ? ('all' as const) : shape === 'any' ? ('any' as const) : { nOfM: 2 },
            steps: [a, b, c],
          },
        }));
      }),
    );
  });

const candidatesArb = fc.dictionary(
  fc.constantFrom(
    's1',
    's2',
    's3',
    's4',
    's5',
    's6',
    's7',
    's8',
    's9',
    's10',
    's11',
    's12',
    's13',
    's14',
    's15',
    's16',
  ),
  fc.subarray([...USERS], { minLength: 1 }),
);

type Command =
  | {
      readonly kind: 'decide';
      readonly step: number;
      readonly actor: number;
      readonly outcome: number;
      readonly signed: boolean;
    }
  | { readonly kind: 'fire'; readonly timer: number }
  | { readonly kind: 'recall' }
  | { readonly kind: 'withdraw' }
  | { readonly kind: 'resubmit' };

const commandArb: fc.Arbitrary<Command> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      kind: fc.constant('decide' as const),
      step: fc.nat(30),
      actor: fc.nat(3),
      outcome: fc.nat(4),
      signed: fc.boolean(),
    }),
  },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('fire' as const), timer: fc.nat(60) }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'recall' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'withdraw' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'resubmit' as const }) },
);

const OPEN_LIKE = new Set(['open', 'unassignable']);

function assertInvariants(
  before: WorkflowState,
  after: WorkflowState,
  definitionUnderTest: WorkflowDefinition,
): void {
  // Decisions are append-only and their cycles never go backwards.
  expect(after.decisions.slice(0, before.decisions.length)).toEqual(before.decisions);
  expect(after.cycle).toBeGreaterThanOrEqual(before.cycle);
  // A step is decided at most once per cycle.
  const seen = new Set<string>();
  for (const decision of after.decisions) {
    const key = `${String(decision.cycle)}:${decision.stepKey}`;
    expect(seen.has(key)).toBe(false);
    seen.add(key);
  }
  // Only the system records deemed_accepted; a person never does.
  for (const decision of after.decisions) {
    expect((decision.outcome === 'deemed_accepted') === (decision.actorId === null)).toBe(true);
  }
  // Closed and awaiting instances have nothing live and no pending timer.
  if (after.status !== 'open') {
    expect(after.steps.some((s) => OPEN_LIKE.has(s.status))).toBe(false);
    expect(after.timers.some((t) => t.status === 'pending')).toBe(false);
  } else {
    expect(after.steps.some((s) => OPEN_LIKE.has(s.status))).toBe(true);
  }
  // Closed instances carry an outcome; open and awaiting ones do not.
  expect((after.status === 'closed') === (after.closeOutcome !== null)).toBe(true);
  // Maker-checker: no decision by the submitter on a step that forbids it, no actor twice in a group stage.
  const submitterOf = after.submitterId;
  for (const s of after.steps.filter((x) => x.status === 'decided')) {
    const stepDefinition = definitionUnderTest.stages
      .flatMap((stage) => ('step' in stage ? [stage.step] : stage.group.steps))
      .find((candidate) => candidate.key === s.key);
    if (stepDefinition?.constraints?.actorNot.includes('instance.submitter') === true) {
      expect(s.decidedBy).not.toBe(submitterOf);
    }
  }
  for (const stageIndex of new Set(after.steps.map((s) => s.stageIndex))) {
    const stage = definitionUnderTest.stages[stageIndex];
    if (stage !== undefined && 'group' in stage) {
      const actors = after.steps
        .filter((s) => s.stageIndex === stageIndex && s.decidedBy !== null)
        .map((s) => s.decidedBy);
      expect(new Set(actors).size).toBe(actors.length);
    }
  }
  // The row_version only moves forward, and a change moves it.
  expect(after.rowVersion).toBeGreaterThanOrEqual(before.rowVersion);
}

async function apply(
  state: WorkflowState,
  definitionUnderTest: WorkflowDefinition,
  command: Command,
  table: Record<string, readonly string[]>,
): Promise<Transition | null> {
  const deps = {
    ...makeDeps({ now: T0 }),
    calendar: everyDayCalendar,
    resolveCandidates: (stepDefinition: StepDefinition) =>
      Promise.resolve(
        (table[stepDefinition.key] ?? ['u2']).map((userId) => ({
          userId,
          organisationId: 'org-a',
        })),
      ),
  };
  try {
    if (command.kind === 'decide') {
      const target = state.steps[command.step % state.steps.length];
      if (target === undefined) return null;
      const outcome =
        WORKFLOW_DECISION_OUTCOMES[command.outcome % WORKFLOW_DECISION_OUTCOMES.length] ??
        'approved';
      return await decideStep(
        state,
        definitionUnderTest,
        {
          stepId: target.id,
          actorId: USERS[command.actor % USERS.length] ?? 'u1',
          actorOrganisationId: 'org-a',
          outcome,
          signatureEventId: command.signed ? 'sig' : null,
        },
        deps,
      );
    }
    if (command.kind === 'fire') {
      const timer = state.timers[command.timer % Math.max(state.timers.length, 1)];
      if (timer === undefined) return null;
      return await fireTimer(state, definitionUnderTest, timer.id, {
        ...deps,
        now: new Date(T0.getTime() + 10 * 86_400_000),
      });
    }
    if (command.kind === 'recall')
      return recallWorkflow(state, definitionUnderTest, by(SUBMITTER), deps);
    if (command.kind === 'withdraw')
      return withdrawReturned(state, definitionUnderTest, by(SUBMITTER), deps);
    return await resubmitWorkflow(
      state,
      definitionUnderTest,
      {
        templateVersion: state.templateVersion,
        submitterId: SUBMITTER,
        submitterOrganisationId: 'org-a',
        factsPublic: {},
      },
      deps,
    );
  } catch (error) {
    // A refused command is part of the contract; anything else is a bug.
    if (error instanceof WorkflowRuleError) return null;
    throw error;
  }
}

describe('state machine properties', () => {
  it('no sequence of commands reaches an illegal state', async () => {
    await fc.assert(
      fc.asyncProperty(
        stagesArb,
        candidatesArb,
        fc.array(commandArb, { maxLength: 40 }),
        async (stages, table, commands) => {
          const template = definition(stages, { deemedBasis: 'template' });
          const deps = {
            ...makeDeps({ now: T0 }),
            resolveCandidates: (stepDefinition: StepDefinition) =>
              Promise.resolve(
                (table[stepDefinition.key] ?? ['u2']).map((userId) => ({
                  userId,
                  organisationId: 'org-a',
                })),
              ),
          };
          let state = (await startWorkflow(startInput({ submitterId: SUBMITTER }), template, deps))
            .state;
          for (const command of commands) {
            const before = state;
            const next = await apply(state, template, command, table);
            if (next === null) continue;
            state = next.state;
            assertInvariants(before, state, template);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('every opened step is followed by exactly one decided or cancelled (P-15)', async () => {
    await fc.assert(
      fc.asyncProperty(
        stagesArb,
        candidatesArb,
        fc.array(commandArb, { maxLength: 40 }),
        async (stages, table, commands) => {
          const template = definition(stages, { deemedBasis: 'template' });
          const deps = {
            ...makeDeps({ now: T0 }),
            resolveCandidates: (stepDefinition: StepDefinition) =>
              Promise.resolve(
                (table[stepDefinition.key] ?? ['u2']).map((userId) => ({
                  userId,
                  organisationId: 'org-a',
                })),
              ),
          };
          const awaiting = new Set<string>();
          const record = ({ state, effects }: Transition): void => {
            for (const effect of effects) {
              if (effect.type === 'step_opened') {
                expect(awaiting.has(effect.stepId)).toBe(false);
                awaiting.add(effect.stepId);
              } else if (effect.type === 'step_decided') {
                expect(awaiting.delete(effect.stepId)).toBe(true);
              } else if (effect.type === 'step_cancelled') {
                // A step nobody could take never opened, and may still be cancelled.
                awaiting.delete(effect.stepId);
              }
            }
            const open = state.steps.filter((s) => s.status === 'open').map((s) => s.id);
            expect([...awaiting].sort()).toEqual(open.sort());
            // The hooks run endings before beginnings, so one transition never does both to a step.
            const ids = effects.flatMap((e) =>
              e.type === 'step_opened' || e.type === 'step_decided' || e.type === 'step_cancelled'
                ? [e.stepId]
                : [],
            );
            expect(new Set(ids).size).toBe(ids.length);
          };
          let current = await startWorkflow(startInput({ submitterId: SUBMITTER }), template, deps);
          record(current);
          for (const command of commands) {
            const next = await apply(current.state, template, command, table);
            if (next === null) continue;
            current = next;
            record(current);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('a closed instance refuses every command', async () => {
    await fc.assert(
      fc.asyncProperty(commandArb, async (command) => {
        const template = definition([{ step: step('only') }]);
        const started = await startWorkflow(startInput(), template, makeDeps());
        const stepId = started.state.steps[0]?.id ?? '';
        const closed = (
          await decideStep(
            started.state,
            template,
            { stepId, actorId: 'reviewer', actorOrganisationId: 'org-a', outcome: 'approved' },
            makeDeps(),
          )
        ).state;
        const result = await apply(closed, template, command, {});
        expect(result === null || result.effects.length === 0).toBe(true);
      }),
      { numRuns: 60 },
    );
  });

  it('recall succeeds if and only if the instance is open and no decision exists in the cycle', async () => {
    await fc.assert(
      fc.asyncProperty(
        stagesArb,
        fc.array(commandArb, { maxLength: 15 }),
        async (stages, commands) => {
          const template = definition(stages, { deemedBasis: 'template' });
          let state = (
            await startWorkflow(startInput({ submitterId: SUBMITTER }), template, makeDeps())
          ).state;
          for (const command of commands) {
            const next = await apply(state, template, command, {});
            if (next !== null) state = next.state;
          }
          const decided = state.decisions.some((d) => d.cycle === state.cycle);
          let recalled = true;
          try {
            recallWorkflow(state, template, by(SUBMITTER), makeDeps());
          } catch {
            recalled = false;
          }
          expect(recalled).toBe(state.status === 'open' && !decided);
        },
      ),
      { numRuns: 150 },
    );
  });
});
