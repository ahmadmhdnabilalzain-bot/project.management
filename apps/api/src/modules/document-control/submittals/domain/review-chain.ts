/**
 * The review chain of a submittal (design 02 §2.4.6): the main contractor checks, then the
 * consultant reviews. Who exactly is decided at submit and kept in the instance's facts.
 */
import type { SubmittalKind } from '@pm/contracts';
import type { Permission } from '@pm/policy';

export const SUBMITTAL_TEMPLATE_KEY = '02.submittal_review';
/** Method statements and RAMS: the consultant and its HSE adviser side by side. */
export const SUBMITTAL_HSE_TEMPLATE_KEY = '02.submittal_review_hse';
/** The approval of a subcontractor or supplier: the client decides after the consultant. */
export const SUBMITTAL_CLIENT_TEMPLATE_KEY = '02.submittal_review_client';

const HSE_ADVISER = 'consultant_hse_adviser';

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
  hseReview: {
    party: 'lead_consultant',
    // A fact of its own: a routing rule may give the consultant's review to another company.
    fact: 'hseOrg',
    permission: 'submittal:review',
    decidedWith: ['submittal:approve', 'submittal:reject'],
  },
  clientApproval: {
    party: 'developer',
    fact: 'clientOrg',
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

/** The steps that answer the contractor for the consultant. */
export const isConsultantStep = (key: string): boolean =>
  key === 'consultantReview' || key === 'hseReview';

/**
 * The steps whose answer reaches the contractor from outside: a return by any of them names a date
 * to send the submittal again, and is recorded only by somebody still in that seat.
 */
export const answersTheContractor = (key: string): boolean =>
  isConsultantStep(key) || key === 'clientApproval';

/**
 * Whether this person has answered the consultant's other review. The engine refuses them the
 * second one (two people answer the two, also when one holds the rights of both), so it is not
 * offered.
 */
export const answeredTheOtherReview = (
  stepKey: string,
  userId: string,
  answers: readonly { readonly stepKey: string; readonly actorId: string | null }[],
): boolean =>
  isConsultantStep(stepKey) &&
  answers.some(
    (answer) =>
      isConsultantStep(answer.stepKey) && answer.stepKey !== stepKey && answer.actorId === userId,
  );

/** Whether the two consultant reviews of a chain that has both can go to two people. */
export function twoCanAnswer(
  consultant: readonly string[] | undefined,
  adviser: readonly string[] | undefined,
): boolean {
  if (consultant === undefined || adviser === undefined) return true;
  return consultant.some((one) => adviser.some((other) => other !== one));
}

/** A proposed company is decided, not a document to build from: its files carry no stamp. */
export const stampsFiles = (kind: SubmittalKind): boolean => kind !== 'party_approval';

export const hasHseReview = (kind: SubmittalKind): boolean =>
  kind === 'method_statement' || kind === 'rams';

/**
 * Whether a person with these roles is offered the step: the HSE review is the HSE adviser's, and
 * beside it the consultant's review is not offered to somebody who is only that.
 */
export function takesStep(
  kind: SubmittalKind,
  step: ReviewStepKey,
  roles: readonly string[],
): boolean {
  if (step === 'hseReview') return roles.includes(HSE_ADVISER);
  if (step === 'consultantReview' && hasHseReview(kind)) {
    return roles.some((role) => role !== HSE_ADVISER);
  }
  return true;
}

/** The default template a project starts with. A published version is never edited. */
/** Steps whose outcome never leaves the company that decides them. */
export const INTERNAL_STEP_KEYS: ReadonlySet<string> = new Set(['contractorCheck']);

export const DEFAULT_SUBMITTAL_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 3,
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
        // Design 02 §3.3: A and B need the right to approve, C and D the right to reject.
        // Design 02 §4.2: 14 calendar days for materials and shop drawings. It reminds and marks
        // the step overdue; nothing is ever decided because a date passed.
        sla: {
          due: { unit: 'calendar_days', amount: 14 },
          // The days begin when the record reaches the consultant; a day off moves the date on.
          dueOnWorkingDay: true,
          reminders: [{ fraction: 0.8 }],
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

const [CONTRACTOR_STAGE, CONSULTANT_STAGE] = DEFAULT_SUBMITTAL_CHAIN.stages;

/** Design 02 §3.4 `client_approval`, after the consultant and only when the consultant approves. */
export const DEFAULT_SUBMITTAL_CLIENT_CHAIN = {
  revision: 1,
  stages: [
    CONTRACTOR_STAGE,
    CONSULTANT_STAGE,
    {
      step: {
        ...CONSULTANT_STAGE.step,
        key: 'clientApproval',
        label: { en: 'Client approval', ar: 'اعتماد المالك' },
        assigneeRule: { kind: 'role', role: 'developer_representative' },
      },
    },
  ],
} as const;

/** Design 02 §4.2: 7 calendar days for a method statement or a RAMS, for both reviews. */
const HSE_SLA = {
  ...CONSULTANT_STAGE.step.sla,
  due: { unit: 'calendar_days', amount: 7 },
} as const;

/** The group's result is the worse of the two answers: the engine's default ranking. */
export const DEFAULT_SUBMITTAL_HSE_CHAIN = {
  revision: 1,
  stages: [
    CONTRACTOR_STAGE,
    {
      group: {
        key: 'consultantAndHse',
        join: 'all',
        steps: [
          { ...CONSULTANT_STAGE.step, sla: HSE_SLA },
          {
            ...CONSULTANT_STAGE.step,
            key: 'hseReview',
            label: { en: 'HSE review', ar: 'مراجعة الصحة والسلامة' },
            sla: HSE_SLA,
            assigneeRule: { kind: 'role', role: HSE_ADVISER },
          },
        ],
      },
    },
  ],
} as const;

/** What one kind of submittal runs on: its template and the steps that need a reviewer. */
export function reviewChainOf(kind: SubmittalKind) {
  const chain = baseChainOf(kind);
  return {
    ...chain,
    // Nobody decides on what they prepared or sent. The template says it and the submit passes it
    // to the engine again, so a republished template cannot drop the rule.
    constraints: chain.stepKeys.map((stepKey) => ({ stepKey, actorNot: ['instance.submitter'] })),
  };
}
export type ReviewChain = ReturnType<typeof reviewChainOf>;

function baseChainOf(kind: SubmittalKind) {
  if (kind === 'party_approval') {
    return {
      templateKey: SUBMITTAL_CLIENT_TEMPLATE_KEY,
      definition: DEFAULT_SUBMITTAL_CLIENT_CHAIN,
      stepKeys: ['contractorCheck', 'consultantReview', 'clientApproval'] as const,
    };
  }
  return hasHseReview(kind)
    ? {
        templateKey: SUBMITTAL_HSE_TEMPLATE_KEY,
        definition: DEFAULT_SUBMITTAL_HSE_CHAIN,
        stepKeys: ['contractorCheck', 'consultantReview', 'hseReview'] as const,
      }
    : {
        templateKey: SUBMITTAL_TEMPLATE_KEY,
        definition: DEFAULT_SUBMITTAL_CHAIN,
        stepKeys: ['contractorCheck', 'consultantReview'] as const,
      };
}

type Unsigned<T> = Omit<T, 'signatureRequired' | 'signatureMinAcr'>;

function unsigned<T extends object>(step: T): Unsigned<T> {
  const {
    signatureRequired: _asked,
    signatureMinAcr: _level,
    ...rest
  } = step as T & { readonly signatureRequired?: boolean; readonly signatureMinAcr?: string };
  return rest;
}

/**
 * The chain as it stood before signing was asked of the consultant. The demo seed decides its
 * past reviews under it, so that no signature is ever made up for them.
 */
export const SUBMITTAL_CHAIN_WITHOUT_SIGNATURE = {
  stages: DEFAULT_SUBMITTAL_CHAIN.stages.map(({ step }) => ({ step: unsigned(step) })),
};

export const SUBMITTAL_CLIENT_CHAIN_WITHOUT_SIGNATURE = {
  stages: DEFAULT_SUBMITTAL_CLIENT_CHAIN.stages.map(({ step }) => ({ step: unsigned(step) })),
};

const [, HSE_GROUP] = DEFAULT_SUBMITTAL_HSE_CHAIN.stages;

/** The HSE chain without a signature, for a story that is not about signing. */
export const SUBMITTAL_HSE_CHAIN_WITHOUT_SIGNATURE = {
  stages: [
    SUBMITTAL_CHAIN_WITHOUT_SIGNATURE.stages[0],
    { group: { ...HSE_GROUP.group, steps: HSE_GROUP.group.steps.map(unsigned) } },
  ],
};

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
