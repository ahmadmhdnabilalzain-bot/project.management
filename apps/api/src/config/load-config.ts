import { type AppConfig, envSchema, toAppConfig } from './app-config.js';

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

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * Parses and validates an environment. Pure: pass any record (tests do).
 * Throws {@link ConfigValidationError} naming every missing or invalid variable.
 */
export function loadConfig(environment: Environment): AppConfig {
  const result = envSchema.safeParse(environment);
  if (result.success) {
    return toAppConfig(result.data);
  }
  const issues = result.error.issues.map((issue): ConfigIssue => {
    const variable = issue.path.map(String).join('.') || '(environment)';
    // A custom rule keeps its own message even when the variable is unset: it says why the
    // variable is required (for example "must be set explicitly when NODE_ENV=production").
    const isMissing = environment[variable] === undefined && issue.code !== 'custom';
    return { variable, problem: isMissing ? 'is required but not set' : issue.message };
  });
  throw new ConfigValidationError(issues);
}

/** The only place in the application that reads `process.env` (Standards §3). */
export function loadConfigFromProcess(): AppConfig {
  return loadConfig(process.env);
}
