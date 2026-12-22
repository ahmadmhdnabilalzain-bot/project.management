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
  },
  consultantReview: {
    party: 'lead_consultant',
    fact: 'consultantOrg',
    permission: 'submittal:review',
  },
} as const satisfies Record<
  string,
  { readonly party: string; readonly fact: string; readonly permission: Permission }
>;
export type ReviewStepKey = keyof typeof REVIEW_STEPS;

export const isReviewStepKey = (key: string): key is ReviewStepKey =>
  Object.hasOwn(REVIEW_STEPS, key);

/** The default template a project starts with. A published version is never edited. */
/** Steps whose outcome never leaves the company that decides them. */
export const INTERNAL_STEP_KEYS: ReadonlySet<string> = new Set(['contractorCheck']);

export const DEFAULT_SUBMITTAL_CHAIN = {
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
        outcomes: ['approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected'],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
} as const;

/**
 * Nobody decides on what they prepared or sent. The template says it and the submit passes it to the
 * engine again, so a republished template cannot drop the rule.
 */
export const REVIEW_CONSTRAINTS = Object.keys(REVIEW_STEPS).map((stepKey) => ({
  stepKey,
  actorNot: ['instance.submitter'],
}));
