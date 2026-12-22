/** What `keys:rotate-seal` was asked to do. */
export type RotateSealCommand =
  | { readonly tenantId: string; readonly kind: 'if-due' | 'now' }
  | {
      readonly tenantId: string;
      readonly kind: 'compromised';
      readonly kid: string;
      readonly at: Date;
    };

export const USAGE = 'Usage: keys:rotate-seal <tenant-uuid> [--now | --compromised <kid> <time>]';

/** An instant with its zone, so that nobody's local time is guessed. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const WALL_TIME_LENGTH = 'yyyy-mm-ddThh:mm:ss'.length;

/**
 * The instant that `time` names. Undefined for one that no calendar or clock has, such as
 * 30 February: `Date` would move it to another instant.
 */
function instantOf(time: string): Date | undefined {
  if (!INSTANT.test(time)) {
    return undefined;
  }
  const wall = time.slice(0, WALL_TIME_LENGTH);
  const asUtc = new Date(`${wall}Z`);
  const at = new Date(time);
  return !Number.isNaN(asUtc.getTime()) &&
    asUtc.toISOString().startsWith(wall) &&
    !Number.isNaN(at.getTime())
    ? at
    : undefined;
}

export function parseArguments(
  args: readonly string[],
  now: Date = new Date(),
): RotateSealCommand | undefined {
  const [tenantId, flag, kid, time, ...rest] = args;
  if (tenantId === undefined || tenantId.startsWith('-') || rest.length > 0) {
    return undefined;
  }
  if (flag === undefined) {
    return { tenantId, kind: 'if-due' };
  }
  if (flag === '--now' && kid === undefined) {
    return { tenantId, kind: 'now' };
  }
  if (flag !== '--compromised' || kid === undefined || time === undefined) {
    return undefined;
  }
  const at = instantOf(time);
  return at === undefined || at > now ? undefined : { tenantId, kind: 'compromised', kid, at };
}
