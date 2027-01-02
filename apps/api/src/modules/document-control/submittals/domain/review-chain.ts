/**
 * The review chain of a submittal (design 02 §2.4.6): the main contractor checks, then the
 * consultant reviews. Who exactly is decided at submit and kept in the instance's facts.
 */
import type { Permission } from '@pm/policy';

export const SUBMITTAL_TEMPLATE_KEY = '02.submittal_review';

export const REVIEW_STEPS = {
  contractorCheck: {
    // Whoever submits checks its own work first: the main contractor, or a contractor the owner
    // appointed directly, without the main contractor seeing it (design 02 §2.4.6).
    party: 'submitter',
    fact: 'contractorOrg',
    permission: 'submittal:check',
    decidedWith: ['submittal:check'],
  },
  consultantReview: {
    party: 'lead_consultant',
    fact: 'consultantOrg',
    // The step's own permission is for comments; a code needs one of `decidedWith`.
    permission: 'submittal:review',
    decidedWith: ['submittal:approve', 'submittal:reject'],
  },
} as const satisfies Record<
  string,
  {
    readonly party: string;
    readonly fact: string;
    readonly permission: Permission;
    /** What the outcomes of the step need. A reviewer holds at least one of them. */
    readonly decidedWith: readonly Permission[];
  }
>;
export type ReviewStepKey = keyof typeof REVIEW_STEPS;

export const isReviewStepKey = (key: string): key is ReviewStepKey =>
  Object.hasOwn(REVIEW_STEPS, key);

/** The default template a project starts with. A published version is never edited. */
/** Steps whose outcome never leaves the company that decides them. */
export const INTERNAL_STEP_KEYS: ReadonlySet<string> = new Set(['contractorCheck']);

export const DEFAULT_SUBMITTAL_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 4,
  stages: [
    {
      step: {
        key: 'contractorCheck',
        label: { en: 'Contractor check', ar: 'تدقيق المقاول' },
        permission: REVIEW_STEPS.contractorCheck.permission,
        // Nobody decides on what they prepared or sent.
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: ['approved', 'revise_and_resubmit'],
        assigneeRule: { kind: 'role', role: 'contractor_document_controller' },
      },
    },
    {
      step: {
        key: 'consultantReview',
        label: { en: 'Consultant review', ar: 'مراجعة الاستشاري' },
        permission: REVIEW_STEPS.consultantReview.permission,
        constraints: { actorNot: ['instance.submitter'] },
        // The consultant's answer goes out signed; the contractor's own check is not (R-25).
        signatureRequired: true,
        // Design `digital-signatures-basic.md` 2.3: a review signature asks no second factor. A step
        // that says nothing is read as asking for one (RULINGS §25).
        signatureMinAcr: 'pm-password',
        // One question to the submitter in a cycle; the days stop while it waits (ADR-0014 D3).
        clarification: { max: 1 },
        // Design 02 §3.3: A and B need the right to approve, C and D the right to reject.
        // Design 02 §4.2: 14 calendar days for materials and shop drawings. It reminds and marks
        // the step overdue; nothing is ever decided because a date passed.
        sla: {
          due: { unit: 'calendar_days', amount: 14 },
          // The days begin when the record reaches the consultant; a day off moves the date on.
          dueOnWorkingDay: true,
          reminders: [{ fraction: 0.8 }],
          pauseOn: ['request_clarification'],
        },
        outcomes: [
          { outcome: 'approved', permission: 'submittal:approve' },
          { outcome: 'approved_with_comments', permission: 'submittal:approve' },
          { outcome: 'revise_and_resubmit', permission: 'submittal:reject' },
          { outcome: 'rejected', permission: 'submittal:reject' },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
} as const;

/**
 * The chain as it stood before signing was asked of the consultant. The demo seed decides its
 * past reviews under it, so that no signature is ever made up for them.
 */
export const SUBMITTAL_CHAIN_WITHOUT_SIGNATURE = {
  stages: DEFAULT_SUBMITTAL_CHAIN.stages.map(({ step }) => {
    const {
      signatureRequired: _asked,
      signatureMinAcr: _level,
      ...unsigned
    } = step as typeof step & {
      readonly signatureRequired?: boolean;
      readonly signatureMinAcr?: string;
    };
    return { step: unsigned };
  }),
};

/**
 * Nobody decides on what they prepared or sent. The template says it and the submit passes it to the
 * engine again, so a republished template cannot drop the rule.
 */
export const REVIEW_CONSTRAINTS = Object.keys(REVIEW_STEPS).map((stepKey) => ({
  stepKey,
  actorNot: ['instance.submitter'],
}));

/**
 * The key of an approval still to come once a step at `stageIndex` is decided: another step of
 * that stage or of a later one that nobody has decided in this cycle.
 */
export function approvalStillOpen(
  steps: readonly { readonly key: string; readonly stageIndex: number }[],
  stageIndex: number,
  decided: ReadonlySet<string>,
): string | undefined {
  return steps.find((step) => step.stageIndex >= stageIndex && !decided.has(step.key))?.key;
}

/** The default chain with the steps a project listed, in the default order, and its two numbers. */
export function projectChain(
  steps: readonly {
    readonly key: ReviewStepKey;
    readonly dueDays?: number | undefined;
    readonly questions?: number | undefined;
  }[],
): unknown {
  const asked = new Map(steps.map((step) => [step.key, step]));
  return {
    stages: DEFAULT_SUBMITTAL_CHAIN.stages.flatMap(({ step }): unknown[] => {
      const wanted = asked.get(step.key);
      if (wanted === undefined) return [];
      if (!('sla' in step)) return [{ step }];
      const { clarification, sla, ...rest } = step;
      const questions = wanted.questions ?? clarification.max;
      const { pauseOn, ...clock } = sla;
      const timed = { ...clock, due: { ...sla.due, amount: wanted.dueDays ?? sla.due.amount } };
      // A clock that pauses for a question needs questions (the definition refuses it otherwise).
      return [
        {
          step:
            questions === 0
              ? { ...rest, sla: timed }
              : { ...rest, clarification: { max: questions }, sla: { ...timed, pauseOn } },
        },
      ];
    }),
  };
}
