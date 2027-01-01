/** Problem codes material samples own (design material samples 5). */
export const SAMPLE_PROBLEM_CODES = {
  /** Sending a sample for a company the sender does not answer for (R-SMP-1). */
  sampleSubmitterNotResponsible: 'SAMPLE_SUBMITTER_NOT_RESPONSIBLE',
  /** A replacement or a withdrawal of a register entry that is no longer the current one. */
  approvedSampleNotCurrent: 'APPROVED_SAMPLE_NOT_CURRENT',
  /** The sample was used up, thrown away or lost: nothing more is recorded about it. */
  custodyClosed: 'CUSTODY_CLOSED',
} as const;
export type SampleProblemCode = (typeof SAMPLE_PROBLEM_CODES)[keyof typeof SAMPLE_PROBLEM_CODES];

export const SAMPLE_PROBLEM_STATUS: Readonly<Record<SampleProblemCode, number>> = {
  [SAMPLE_PROBLEM_CODES.sampleSubmitterNotResponsible]: 422,
  [SAMPLE_PROBLEM_CODES.approvedSampleNotCurrent]: 422,
  [SAMPLE_PROBLEM_CODES.custodyClosed]: 422,
};
