import { verifyBundle } from './bundle.js';

/** Exit codes of `pm-verify-bundle`. */
export const EXIT_VALID = 0;
export const EXIT_NOT_VALID = 1;
export const EXIT_USAGE = 2;

export interface CliIo {
  readFile(path: string): string;
  write(text: string): void;
  now(): string;
}

/**
 * The offline verifier command: `pm-verify-bundle <bundle.json>`. Prints the
 * verification result as JSON. All I/O is injected so it stays testable; only
 * `cli.ts` wires the real file system and clock.
 */
export function runCli(args: readonly string[], io: CliIo): number {
  const [path, ...extra] = args;
  if (path === undefined || extra.length > 0) {
    io.write('usage: pm-verify-bundle <bundle.json>\n');
    return EXIT_USAGE;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(io.readFile(path));
  } catch (error) {
    io.write(
      `cannot read a JSON bundle from ${path}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return EXIT_USAGE;
  }
  const result = verifyBundle(parsed, io.now());
  io.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.verdict === 'valid' ? EXIT_VALID : EXIT_NOT_VALID;
}
