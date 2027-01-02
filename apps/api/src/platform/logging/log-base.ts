/**
 * The installation stamp of a log line: the process role and which installation it is (L-059).
 * The one place that builds it, and that keeps its keys to itself (RULINGS §15): no log object and
 * no child binding can write over it.
 */
import type { InstallationIdentity } from '../../config/installation-config.js';

export type ServiceName =
  | 'api'
  | 'relay'
  | 'worker'
  | 'republish'
  | 'dead-letters'
  | 'attachment-sweeper'
  | 'attendance-simulator'
  | 'key-guard';

const RESERVED = ['service', 'client', 'version', 'commit'] as const;

const isReserved = (key: string): key is (typeof RESERVED)[number] =>
  (RESERVED as readonly string[]).includes(key);

/** `version` becomes `loggedVersion`: a caller's own value stays readable beside the stamp. */
const renamed = (key: string): string => `logged${key.charAt(0).toUpperCase()}${key.slice(1)}`;

/** Picks the fields by name, so a whole configuration object can be passed in. */
export function logStamp(service: ServiceName, { client, version, commit }: InstallationIdentity) {
  const base = { service, client, version, commit };
  return {
    base,
    /** For `formatters.log`: the log object without the reserved keys. */
    reserve(object: Record<string, unknown>): Record<string, unknown> {
      return Object.fromEntries(
        Object.entries(object).flatMap(([key, value]): [string, unknown][] => {
          if (!isReserved(key)) {
            return [[key, value]];
          }
          return value === undefined || value === base[key] ? [] : [[renamed(key), value]];
        }),
      );
    },
    /**
     * pino writes child bindings past `formatters.log`, but not past the serializers: a binding
     * that differs from the stamp is dropped. `base` itself passes, being equal.
     */
    serializers: Object.fromEntries(
      RESERVED.map((key) => [key, (value: unknown) => (value === base[key] ? value : undefined)]),
    ),
  };
}
