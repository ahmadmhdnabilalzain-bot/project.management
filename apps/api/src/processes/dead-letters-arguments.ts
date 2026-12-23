/** What the operator command of `dead-letters-process.ts` accepts, and how it refuses the rest. */
import { parseArgs } from 'node:util';
import { z } from 'zod';

export const USAGE = [
  'dead-letters list [--consumer <name>] [--limit N]',
  'dead-letters replay --consumer <name> (--event <id> | --all) [--limit N] [--force] [--execute]',
  'dead-letters discard --consumer <name> --event <id> --reason <text> [--execute]',
  'dead-letters quarantine-list [--limit N]',
  'dead-letters quarantine-release --event <id> [--execute]',
  'dead-letters copy-restart --attachment <id> [--project <id> --company <id>] [--execute]',
].join(' | ');

/** The command was not understood: nothing was connected to. */
export class DeadLetterUsageError extends Error {
  constructor(problem: string) {
    super(`${problem}. Usage: ${USAGE}`);
    this.name = 'DeadLetterUsageError';
  }
}

export type DeadLetterArguments =
  | { readonly action: 'list'; readonly consumer?: string; readonly limit: number }
  | {
      readonly action: 'replay';
      readonly consumer: string;
      /** `undefined` replays the oldest `limit`. */
      readonly eventId?: string;
      readonly limit: number;
      readonly force: boolean;
      readonly execute: boolean;
    }
  | {
      readonly action: 'discard';
      readonly consumer: string;
      readonly eventId: string;
      readonly reason: string;
      readonly execute: boolean;
    }
  | { readonly action: 'quarantine-list'; readonly limit: number }
  | { readonly action: 'quarantine-release'; readonly eventId: string; readonly execute: boolean }
  | {
      readonly action: 'copy-restart';
      readonly attachmentId: string;
      readonly projectId?: string;
      readonly companyId?: string;
      readonly execute: boolean;
    };

const FLAGS = {
  list: ['consumer', 'limit'],
  replay: ['consumer', 'event', 'all', 'limit', 'force', 'execute'],
  discard: ['consumer', 'event', 'reason', 'execute'],
  'quarantine-list': ['limit'],
  'quarantine-release': ['event', 'execute'],
  'copy-restart': ['attachment', 'project', 'company', 'execute'],
} as const;

const DEFAULT_LIMIT = 50;
const limitValue = z.coerce.number().int().min(1).max(10_000);
const id = z.uuid();
/** Logged as written, so short: it must hold no business data. */
const reasonText = z.string().trim().min(1).max(200);

export function parseDeadLetterArguments(argv: readonly string[]): DeadLetterArguments {
  const [action = '', ...rest] = argv;
  if (!Object.hasOwn(FLAGS, action)) {
    throw new DeadLetterUsageError(`"${action}" is not an action`);
  }
  const name = action as keyof typeof FLAGS;
  const values = readFlags(rest);
  const allowed: readonly string[] = FLAGS[name];
  const extra = Object.keys(values).find((flag) => !allowed.includes(flag));
  if (extra !== undefined) {
    throw new DeadLetterUsageError(`--${extra} does not apply to "${name}"`);
  }
  const check = <T>(flag: string, schema: z.ZodType<T>, value: unknown): T => {
    const result = schema.safeParse(value);
    if (!result.success) {
      throw new DeadLetterUsageError(`--${flag} is missing or not valid`);
    }
    return result.data;
  };
  const limit = () => check('limit', limitValue, values.limit ?? DEFAULT_LIMIT);
  const consumer = () => check('consumer', z.string().min(1), values.consumer);
  const event = () => check('event', id, values.event);
  const execute = values.execute === true;
  switch (name) {
    case 'list':
      return {
        action: name,
        limit: limit(),
        ...(values.consumer === undefined ? {} : { consumer: values.consumer }),
      };
    case 'replay': {
      if ((values.event === undefined) === (values.all !== true)) {
        throw new DeadLetterUsageError('name exactly one of --event and --all');
      }
      return {
        action: name,
        consumer: consumer(),
        limit: limit(),
        force: values.force === true,
        execute,
        ...(values.event === undefined ? {} : { eventId: event() }),
      };
    }
    case 'discard':
      return {
        action: name,
        consumer: consumer(),
        eventId: event(),
        reason: check('reason', reasonText, values.reason),
        execute,
      };
    case 'quarantine-list':
      return { action: name, limit: limit() };
    case 'quarantine-release':
      return { action: name, eventId: event(), execute };
    case 'copy-restart': {
      if ((values.project === undefined) !== (values.company === undefined)) {
        throw new DeadLetterUsageError('--project and --company go together');
      }
      return {
        action: name,
        attachmentId: check('attachment', id, values.attachment),
        execute,
        ...(values.project === undefined
          ? {}
          : {
              projectId: check('project', id, values.project),
              companyId: check('company', id, values.company),
            }),
      };
    }
  }
}

function readFlags(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: false,
      options: {
        consumer: { type: 'string' },
        event: { type: 'string' },
        all: { type: 'boolean' },
        limit: { type: 'string' },
        force: { type: 'boolean' },
        reason: { type: 'string' },
        attachment: { type: 'string' },
        project: { type: 'string' },
        company: { type: 'string' },
        execute: { type: 'boolean' },
      },
    }).values;
  } catch (error) {
    throw new DeadLetterUsageError(error instanceof Error ? error.message : 'unreadable arguments');
  }
}
