import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

interface Problem {
  readonly code: ProblemCode;
  readonly status: number;
  readonly detail: string;
}

const referenceInvalid = (detail: string): Problem => ({
  code: PROBLEM_CODES.referenceInvalid,
  status: 422,
  detail,
});
const conflict = (detail: string): Problem => ({
  code: PROBLEM_CODES.conflict,
  status: 409,
  detail,
});

const PROBLEMS = {
  SESSION_NOT_FOUND: {
    code: PROBLEM_CODES.notFound,
    status: 404,
    detail: 'The requested resource was not found.',
  },
  TOPIC_UNKNOWN: referenceInvalid('There is no such topic in this language.'),
  LOCATION_UNKNOWN: referenceInvalid('There is no such location on this project.'),
  WORKER_NOT_DEPLOYED: referenceInvalid(
    'Your organisation holds no such worker assigned to the project on that day.',
  ),
  PRESENTER_UNKNOWN: referenceInvalid(
    'The presenter is not somebody of your organisation on this project.',
  ),
  HELD_IN_FUTURE: referenceInvalid('A session that has not been held has no attendance.'),
  NO_ATTENDEES: {
    code: PROBLEM_CODES.validationFailed,
    status: 422,
    detail: 'A session with nobody recorded cannot be closed.',
  },
  TALK_CLOSED: conflict('The talk is closed.'),
  INDUCTION_SESSION_CLOSED: {
    code: PROBLEM_CODES.inductionSessionClosed,
    status: 409,
    detail: 'The induction session is closed. Correct an entry with a new one and a reason.',
  },
  RESULT_NOT_FOUND: {
    code: PROBLEM_CODES.notFound,
    status: 404,
    detail: 'The requested resource was not found.',
  },
  ALREADY_CORRECTED: conflict('This entry has been corrected already: correct the newer one.'),
  ALREADY_RECORDED: conflict('One of these people is already recorded for this session.'),
  TOPIC_EXISTS: conflict('This version of the topic is already in the library.'),
  OBSERVATION_NOT_FOUND: {
    code: PROBLEM_CODES.notFound,
    status: 404,
    detail: 'The requested resource was not found.',
  },
  OBSERVATION_NOT_OPEN: {
    code: PROBLEM_CODES.observationNotOpen,
    status: 422,
    detail: 'The observation is past the step this changes.',
  },
  OBSERVATION_NOT_ASSIGNED: {
    code: PROBLEM_CODES.observationNotAssigned,
    status: 422,
    detail: 'No action is waiting to be reported on this observation.',
  },
  OBSERVATION_NOT_DONE: {
    code: PROBLEM_CODES.observationNotDone,
    status: 422,
    detail: 'The action has not been reported done.',
  },
  OBSERVATION_PHOTO_REQUIRED: {
    code: PROBLEM_CODES.observationPhotoRequired,
    status: 422,
    detail: 'Add a photo of the corrected condition, and wait for its virus check.',
  },
  ASSIGNEE_UNKNOWN: referenceInvalid('There is no such company or person working on this project.'),
  RISK_REQUIRED: referenceInvalid('Rate the risk of an unsafe condition.'),
} as const satisfies Record<string, Problem>;

export type TrainingReason = keyof typeof PROBLEMS;

export class TrainingError extends DomainError {
  constructor(
    readonly reason: TrainingReason,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status, detail } = PROBLEMS[reason];
    super(code, status, detail, options);
  }
}

/** The database is the last word; its constraint names say which rule refused. */
const CONSTRAINT_REASONS: Readonly<Record<string, TrainingReason>> = {
  tbt_attendance_person_uq: 'ALREADY_RECORDED',
  induction_results_person_uq: 'ALREADY_RECORDED',
  induction_results_corrected_once_uq: 'ALREADY_CORRECTED',
  tbt_topics_version_uq: 'TOPIC_EXISTS',
  tbt_sessions_location_fk: 'LOCATION_UNKNOWN',
  induction_sessions_location_fk: 'LOCATION_UNKNOWN',
  observations_condition_rated: 'RISK_REQUIRED',
};

export async function refusedAsTrainingError<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const { constraint } = ((error as { cause?: unknown }).cause ?? error) as {
      constraint?: unknown;
    };
    const reason = typeof constraint === 'string' ? CONSTRAINT_REASONS[constraint] : undefined;
    if (reason === undefined) throw error;
    throw new TrainingError(reason, { cause: error });
  }
}
