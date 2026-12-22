/** One thing wrong in a client folder: the file (relative to the folder), where in it, and why. */
export interface ClientConfigIssue {
  readonly file: string;
  readonly key?: string;
  readonly problem: string;
}

/** Thrown when a client folder is invalid. Lists every problem at once. */
export class ClientConfigError extends Error {
  readonly code = 'CLIENT_CONFIG_INVALID';

  constructor(
    readonly issues: readonly ClientConfigIssue[],
    readonly dir: string,
  ) {
    const lines = issues.map(
      ({ file, key, problem }) => `  - ${file}${key === undefined ? '' : ` (${key})`}: ${problem}`,
    );
    super(
      `Invalid client folder ${dir}: ${String(issues.length)} problem(s). ` +
        `Fix these files and restart.\n${lines.join('\n')}`,
    );
    this.name = 'ClientConfigError';
  }
}
