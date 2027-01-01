/**
 * What of a failure may be logged. A database error carries the query's values in its message, and
 * those are a person's words and record text: only the kind, the code and the frames are kept.
 */
export interface LoggedFailure {
  readonly name: string;
  readonly code?: string;
  readonly at: readonly string[];
}

const codeOf = (error: unknown): string | undefined => {
  for (let next = error; next instanceof Error; next = next.cause) {
    if ('code' in next && typeof next.code === 'string') return next.code;
  }
  return undefined;
};

export function failureOf(error: unknown): LoggedFailure {
  if (!(error instanceof Error)) return { name: 'NotAnError', at: [] };
  const code = codeOf(error);
  // Only lines that are stack frames: the message, which may run over several lines, is not one.
  const at = (error.stack ?? '').split('\n').filter((line) => /^\s+at .+:\d+:\d+\)?$/.test(line));
  return { name: error.name, ...(code === undefined ? {} : { code }), at: at.map((l) => l.trim()) };
}
