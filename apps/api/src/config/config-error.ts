export interface ConfigIssue {
  readonly variable: string;
  readonly problem: string;
}

/** Thrown at startup when the environment is invalid. Lists every problem at once. */
export class ConfigValidationError extends Error {
  readonly issues: readonly ConfigIssue[];

  constructor(issues: readonly ConfigIssue[]) {
    const lines = issues.map((issue) => `  - ${issue.variable}: ${issue.problem}`);
    super(
      `Invalid configuration: ${String(issues.length)} problem(s). ` +
        `Fix the environment variables below and restart.\n${lines.join('\n')}`,
    );
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}
