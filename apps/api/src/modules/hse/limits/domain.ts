/**
 * The limits that hold for one company’s permits: the project’s, made stricter by the company’s
 * own where it set any. A company’s limit without a project limit does not count, so a gas test
 * still fails closed until the host has set the project’s.
 */
import type { HseLimitKey } from '@pm/contracts';

export interface LimitValue {
  readonly key: HseLimitKey;
  readonly value: number;
}

/** A lowest level is stricter when higher; every other limit is stricter when lower. */
export const isAsStrict = (key: HseLimitKey, own: number, project: number): boolean =>
  key.endsWith('.min') ? own >= project : own <= project;

export function effectiveLimits(
  project: readonly LimitValue[],
  own: readonly LimitValue[],
): Partial<Record<HseLimitKey, number>> {
  return Object.fromEntries(
    project.map(({ key, value }) => {
      const mine = own.find((one) => one.key === key)?.value;
      return [key, mine !== undefined && isAsStrict(key, mine, value) ? mine : value];
    }),
  );
}
