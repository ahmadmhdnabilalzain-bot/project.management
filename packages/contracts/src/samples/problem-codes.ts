/** Problem codes material samples own (design material samples 5). */
export const SAMPLE_PROBLEM_CODES = {
  /** Sending a sample for a company the sender does not answer for (R-SMP-1). */
  sampleSubmitterNotResponsible: 'SAMPLE_SUBMITTER_NOT_RESPONSIBLE',
} as const;
export type SampleProblemCode = (typeof SAMPLE_PROBLEM_CODES)[keyof typeof SAMPLE_PROBLEM_CODES];

export const SAMPLE_PROBLEM_STATUS: Readonly<Record<SampleProblemCode, number>> = {
  [SAMPLE_PROBLEM_CODES.sampleSubmitterNotResponsible]: 422,
};
