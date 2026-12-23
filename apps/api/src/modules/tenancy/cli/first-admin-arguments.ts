/** The command line of the first-administrator command, checked before any connection. */
import { parseArgs } from 'node:util';
import { inviteUserSchema } from '@pm/contracts';
import { z } from 'zod';
import { HOST_PARTY_TYPES } from '../../../platform/database/schema/tenancy-enums.js';
import type { FirstAdminRequest } from '../provisioning/first-administrator.js';

export const USAGE =
  'install-first-admin --company <name> --party-type <type> --display-name <name> --email <address> [--correct-names] [--demo]';

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

const NAME_MAX_LENGTH = 200;
const name = z
  .string({ error: 'is required' })
  .trim()
  .min(1, 'must not be blank')
  .max(NAME_MAX_LENGTH);

const flags = z.object({
  company: name,
  'party-type': z.enum(HOST_PARTY_TYPES, {
    error: `must be one of ${HOST_PARTY_TYPES.join(', ')}`,
  }),
  'display-name': name,
  email: inviteUserSchema.shape.address,
  'correct-names': z.boolean().default(false),
  demo: z.boolean().default(false),
});

export function firstAdminArguments(args: readonly string[]): FirstAdminRequest {
  const read = flags.safeParse(flagValues(args));
  if (!read.success) {
    throw new UsageError(
      read.error.issues.map((issue) => `--${issue.path.join('.')} ${issue.message}`).join('; '),
    );
  }
  return {
    companyName: read.data.company,
    partyType: read.data['party-type'],
    displayName: read.data['display-name'],
    address: read.data.email,
    correctNames: read.data['correct-names'],
    demo: read.data.demo,
  };
}

function flagValues(args: readonly string[]): unknown {
  try {
    return parseArgs({
      // `pnpm run x -- --flag` passes the separator through.
      args: args[0] === '--' ? args.slice(1) : [...args],
      options: {
        company: { type: 'string' },
        'party-type': { type: 'string' },
        'display-name': { type: 'string' },
        email: { type: 'string' },
        'correct-names': { type: 'boolean' },
        demo: { type: 'boolean' },
      },
    }).values;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'The arguments are unreadable.');
  }
}
