/** A command typed wrongly. Its usage line is safe to print: it holds no value the operator typed. */
export class UsageError extends Error {
  constructor(readonly usage: string) {
    super(`Usage: ${usage}`);
    this.name = 'UsageError';
  }
}
