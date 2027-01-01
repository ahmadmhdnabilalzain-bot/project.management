/** Problem codes of bonds and insurance. Each is `422` unless listed. */
export const SECURITIES_PROBLEM_CODES = {
  /** The bond or policy was released, called or cancelled: its record is closed. */
  securityEnded: 'SECURITY_ENDED',
  /** An extension must end later than the security now does. */
  securityExtensionNotLater: 'SECURITY_EXTENSION_NOT_LATER',
} as const;

export type SecuritiesProblemCode =
  (typeof SECURITIES_PROBLEM_CODES)[keyof typeof SECURITIES_PROBLEM_CODES];

export const SECURITIES_PROBLEM_STATUS: Readonly<Record<SecuritiesProblemCode, number>> =
  Object.fromEntries(Object.values(SECURITIES_PROBLEM_CODES).map((code) => [code, 422])) as Record<
    SecuritiesProblemCode,
    number
  >;
