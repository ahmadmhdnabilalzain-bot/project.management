import { verifyBundle } from './bundle.js';
import type { StoredKey } from './verify-types.js';

/** Exit codes of `pm-verify-bundle`. */
export const EXIT_VALID = 0;
export const EXIT_NOT_VALID = 1;
export const EXIT_USAGE = 2;

const USAGE = 'usage: pm-verify-bundle <bundle.json> --trusted-keys <keys.json>\n';

export interface CliIo {
  readFile(path: string): string;
  write(text: string): void;
  now(): string;
}

/**
 * The offline verifier command:
 * `pm-verify-bundle <bundle.json> --trusted-keys <keys.json>`. The trusted keys
 * file is a JSON array of `{ kid, publicKey, status, compromisedAt }` obtained
 * out of band; keys inside the bundle are never trusted. Prints the result as
 * JSON. All I/O is injected so it stays testable; only `cli.ts` wires the real
 * file system and clock.
 */
export function runCli(args: readonly string[], io: CliIo): number {
  const [path, flag, keysPath, ...extra] = args;
  if (
    path === undefined ||
    flag !== '--trusted-keys' ||
    keysPath === undefined ||
    extra.length > 0
  ) {
    io.write(USAGE);
    return EXIT_USAGE;
  }
  let bundle: unknown;
  let trustedKeys: unknown;
  try {
    bundle = JSON.parse(io.readFile(path));
    trustedKeys = JSON.parse(io.readFile(keysPath));
  } catch (error) {
    io.write(`cannot read JSON input: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_USAGE;
  }
  if (!Array.isArray(trustedKeys)) {
    io.write(`${keysPath} must hold a JSON array of trusted keys\n`);
    return EXIT_USAGE;
  }
  const result = verifyBundle(bundle, trustedKeys as StoredKey[], io.now());
  io.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.verdict === 'valid' ? EXIT_VALID : EXIT_NOT_VALID;
}
