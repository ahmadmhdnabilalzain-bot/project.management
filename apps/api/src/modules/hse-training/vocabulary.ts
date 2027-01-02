/** The words of toolbox talks and inductions (design 04 HSE core, sections 2.3 and 2.4). */
export const LANGUAGES = ['en', 'ar'] as const;
export const TALK_STATUSES = ['planned', 'closed'] as const;
export const INDUCTION_RESULTS = ['passed', 'failed', 'attended'] as const;
export type InductionResult = (typeof INDUCTION_RESULTS)[number];
/** R1 has no devices: the presenter says who was there (design, leader ruling). */
export const ASSURANCES = ['presenter_asserted'] as const;

export const TALK_RECORD_TYPE = 'tbt_attendance';
export const RESULT_RECORD_TYPE = 'induction_result';
export const STATE_RECORD_TYPE = 'person_induction_state';

/** The number series of the two kinds of session. */
export const TRAINING_SERIES = { talk: 'TBT', induction: 'IND' } as const;
