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
export const TRAINING_SERIES = { talk: 'TBT', induction: 'IND', observation: 'OBS' } as const;

/** Safety observations (design 04 HSE core, sections 2.5 and 3.5). */
export const OBSERVATION_TYPES = ['unsafe_act', 'unsafe_condition', 'good_practice'] as const;
export const RISK_RATINGS = ['low', 'medium', 'high'] as const;
export const OBSERVATION_STATUSES = ['open', 'assigned', 'action_done', 'closed'] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];
export const OBSERVATION_CATEGORIES = [
  'work_at_height',
  'scaffold',
  'excavation',
  'lifting',
  'electrical',
  'fire',
  'housekeeping',
  'protective_equipment',
  'plant_and_vehicles',
  'other',
] as const;
/** A high-risk unsafe condition is due within this of being assigned (product default, R-35). */
export const HIGH_RISK_HOURS = 24;

export const OBSERVATION_RECORD_TYPE = 'hse_observation';
export const REPORTER_RECORD_TYPE = 'observation_reporter';
