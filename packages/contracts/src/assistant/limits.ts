/** Fixed values of the project assistant (design `docs/design/project-assistant.md` §9.1). */
export const ASSISTANT_FEATURE = 'assistant';
export const AI_FEATURES = [ASSISTANT_FEATURE, 'hints'] as const;

/** Data classes a tenant may let a model see. S3 and S4 are never allowed, whatever is asked. */
export const AI_ALLOWED_CLASSES = ['S1', 'S2'] as const;
export const AI_REFUSED_CLASSES = ['S3', 'S4'] as const;

/** Accepting the processing statement is recorded against this version; a new one asks again. */
export const ASSISTANT_STATEMENT_VERSION = '2027-01';
/** Where a model request is processed. Not a constraint (L-055 k), but always told. */
export const ASSISTANT_PROCESSING_LOCATION = 'outside the UAE';

export const ASSISTANT_LIMITS = {
  defaultRetentionDays: 30,
  maxRetentionDays: 365,
  /** Nothing is spent until an administrator sets an amount. */
  defaultMonthlyBudgetMicroUsd: 0,
  maxMonthlyBudgetMicroUsd: 100_000_000_000,
  questionLength: 2_000,
  toolCallsPerTurn: 8,
  rowsPerToolCall: 25,
  outputTokens: 1_500,
  turnTimeoutMs: 60_000,
  modelCallTimeoutMs: 30_000,
  /** Three times the estimated cost of a turn; replaced by a measured value with the real model. */
  reservationMicroUsd: 270_000,
  /** The turn timeout plus a margin, so a live turn never outlives its reservation. */
  reservationTtlSeconds: 180,
  toolResultCharacters: 12_000,
  titleCharacters: 200,
  /** A conversation is named after its first question. */
  conversationTitleCharacters: 80,
  /** Earlier questions of the conversation the model is given. */
  historyTurns: 10,
  turnsPerHour: 60,
  longTextCharacters: 1_500,
} as const;
