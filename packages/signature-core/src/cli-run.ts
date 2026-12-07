import { z } from 'zod';

import { verifyBundle, type BundleTrust } from './bundle.js';

/** Exit codes of `pm-verify-bundle`. */
export const EXIT_VALID = 0;
export const EXIT_NOT_VALID = 1;
export const EXIT_USAGE = 2;

const trustSchema: z.ZodType<BundleTrust> = z.strictObject({
  keys: z.array(
    z.strictObject({
      kid: z.string().min(1),
      publicKey: z.unknown(),
      status: z.enum(['active', 'retired', 'compromised']),
      compromisedAt: z.string().nullable(),
    }),
  ),
  requirement: z.strictObject({
    levelMin: z.enum(['basic', 'advanced', 'qualified']),
    acrMin: z.string().min(1).max(64),
  }),
});

const USAGE = 'usage: pm-verify-bundle <bundle.json> --trust <trust.json>\n';

export interface CliIo {
  readFile(path: string): string;
  write(text: string): void;
  now(): string;
}

/**
 * The offline verifier command:
 * `pm-verify-bundle <bundle.json> --trust <trust.json>`. The trusted keys
 * file is a JSON array of `{ kid, publicKey, status, compromisedAt }` obtained
 * out of band; keys inside the bundle are never trusted. Prints the result as
 * JSON. All I/O is injected so it stays testable; only `cli.ts` wires the real
 * file system and clock.
 */
export function runCli(args: readonly string[], io: CliIo): number {
  const [path, flag, trustPath, ...extra] = args;
  if (path === undefined || flag !== '--trust' || trustPath === undefined || extra.length > 0) {
    io.write(USAGE);
    return EXIT_USAGE;
  }
  let bundle: unknown;
  let trust: unknown;
  try {
    bundle = JSON.parse(io.readFile(path));
    trust = JSON.parse(io.readFile(trustPath));
  } catch (error) {
    io.write(`cannot read JSON input: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_USAGE;
  }
  const parsedTrust = trustSchema.safeParse(trust);
  if (!parsedTrust.success) {
    io.write(`${trustPath} must hold { keys: [...], requirement: { levelMin, acrMin } }\n`);
    return EXIT_USAGE;
  }
  const result = verifyBundle(bundle, parsedTrust.data, io.now());
  io.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.verdict === 'valid' ? EXIT_VALID : EXIT_NOT_VALID;
}
