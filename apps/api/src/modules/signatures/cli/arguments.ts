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

export function parseArguments(args: readonly string[]): RotateSealCommand | undefined {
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
  const at = new Date(time);
  return INSTANT.test(time) && !Number.isNaN(at.getTime())
    ? { tenantId, kind: 'compromised', kid, at }
    : undefined;
}
