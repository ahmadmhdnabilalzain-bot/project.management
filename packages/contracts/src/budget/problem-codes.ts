/** Problem codes of cost codes and budget. Each is `422`. */
export const BUDGET_PROBLEM_CODES = {
  /** The company already has a cost code with these characters on the project. */
  budgetCodeTaken: 'BUDGET_CODE_TAKEN',
  /** A company keeps one budget of a project in one currency. */
  budgetCurrencyMismatch: 'BUDGET_CURRENCY_MISMATCH',
  /** Only a contract on which the company is the employer is a commitment of that company. */
  budgetContractInvalid: 'BUDGET_CONTRACT_INVALID',
  /** The budget holds as many cost codes as it may. */
  budgetFull: 'BUDGET_FULL',
} as const;

export type BudgetProblemCode = (typeof BUDGET_PROBLEM_CODES)[keyof typeof BUDGET_PROBLEM_CODES];

export const BUDGET_PROBLEM_STATUS: Readonly<Record<BudgetProblemCode, number>> =
  Object.fromEntries(Object.values(BUDGET_PROBLEM_CODES).map((code) => [code, 422])) as Record<
    BudgetProblemCode,
    number
  >;
