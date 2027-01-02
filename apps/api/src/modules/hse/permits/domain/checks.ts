/**
 * The prerequisite checks of a permit (design 04-hse-core §4.1): one pure function over ids,
 * booleans and numbers. A missing fact fails the check; nothing passes silently.
 */
import {
  type HseLimitKey,
  PTW_GAS_KINDS,
  type PtwCheckDetail,
  type PtwCheckKey,
  type PtwFileRole,
  type PtwReadingKind,
  type PtwTeamRole,
  type PtwType,
} from '@pm/contracts';

export interface ReadingFact {
  readonly kind: PtwReadingKind;
  readonly value: number | null;
  /** Judged against the limit in force when it was taken; kept as the record of that moment. */
  readonly withinLimit: boolean;
  readonly takenAt: Date;
}

export interface PermitFacts {
  readonly team: readonly { readonly role: PtwTeamRole }[];
  /** The holder declared the team inducted. There is no induction register yet (M08-2a). */
  readonly inductionAttested: boolean;
  /** The parts that have a scanned file of this permit. */
  readonly files: ReadonlySet<PtwFileRole>;
  readonly readings: readonly ReadingFact[];
  readonly limits: Readonly<Partial<Record<HseLimitKey, number | undefined>>>;
  readonly unacknowledgedConflicts: number;
  /** A confirmation made before this instant is of an earlier state of the site. */
  readonly confirmedSince: Date | null;
}

export interface CheckResult {
  readonly key: PtwCheckKey;
  readonly passed: boolean;
  readonly detail: PtwCheckDetail;
}

type Check = (facts: PermitFacts, now: Date) => PtwCheckDetail;

const needsFile =
  (file: PtwFileRole): Check =>
  ({ files }) =>
    files.has(file) ? 'ok' : 'attachment_missing';

const hasRoles = (facts: PermitFacts, ...roles: PtwTeamRole[]): boolean =>
  roles.every((role) => facts.team.some((member) => member.role === role));

const latest = (readings: readonly ReadingFact[], kind: PtwReadingKind): ReadingFact | undefined =>
  readings
    .filter((reading) => reading.kind === kind)
    .reduce<ReadingFact | undefined>(
      (found, one) => (found === undefined || one.takenAt >= found.takenAt ? one : found),
      undefined,
    );

/** Whether a value passes the project's limit for its gas; no value or no limit fails. */
export function gasWithinLimit(
  kind: PtwReadingKind,
  value: number | null,
  limits: PermitFacts['limits'],
): boolean {
  if (value === null) return false;
  if (kind === 'oxygen') {
    const min = limits['gas.oxygen.min'];
    const max = limits['gas.oxygen.max'];
    return min !== undefined && max !== undefined && value >= min && value <= max;
  }
  const max = limits[`gas.${kind}.max` as HseLimitKey];
  return max !== undefined && value <= max;
}

const GAS_LIMIT_KEYS = [
  'gas.oxygen.min',
  'gas.oxygen.max',
  'gas.flammable.max',
  'gas.hydrogen_sulphide.max',
  'gas.carbon_monoxide.max',
] as const;

const gasTest: Check = ({ readings, limits }, now) => {
  const maxAge = limits['gas.max_age_minutes'];
  if (maxAge === undefined || GAS_LIMIT_KEYS.some((key) => limits[key] === undefined)) {
    return 'limit_not_configured';
  }
  for (const kind of PTW_GAS_KINDS) {
    const reading = latest(readings, kind);
    if (reading === undefined) return 'reading_missing';
    if (!reading.withinLimit || !gasWithinLimit(kind, reading.value, limits)) {
      return 'reading_over_limit';
    }
    if (now.getTime() - reading.takenAt.getTime() > maxAge * 60_000) return 'reading_stale';
  }
  return 'ok';
};

/** One of these confirmations, given and still of the present state of the site. */
const confirmed = (
  { readings, confirmedSince }: PermitFacts,
  ...kinds: PtwReadingKind[]
): PtwCheckDetail => {
  const given = kinds
    .map((kind) => latest(readings, kind))
    .filter((reading) => reading?.withinLimit === true);
  if (given.length === 0) return 'reading_missing';
  const fresh = given.some(
    (reading) => confirmedSince === null || (reading?.takenAt ?? 0) >= confirmedSince,
  );
  return fresh ? 'ok' : 'reading_stale';
};

const CHECKS: Readonly<Record<PtwCheckKey, Check>> = {
  rams_attached: needsFile('rams'),
  team_listed: ({ team, inductionAttested }) => {
    if (team.length === 0) return 'team_empty';
    return inductionAttested ? 'induction_attested' : 'induction_invalid';
  },
  isolation_confirmed: (facts) =>
    facts.files.has('isolation_certificate')
      ? confirmed(facts, 'isolation_confirmed', 'energisation_approved')
      : 'attachment_missing',
  hot_work_area_cleared: (facts) => {
    const cleared = confirmed(facts, 'hot_work_area_cleared');
    if (cleared !== 'ok') return cleared;
    return hasRoles(facts, 'fire_watch') ? 'ok' : 'role_missing';
  },
  gas_test_within_limit: gasTest,
  rescue_plan_attached: (facts) => {
    if (!facts.files.has('rescue_plan')) return 'attachment_missing';
    return hasRoles(facts, 'standby') ? 'ok' : 'role_missing';
  },
  rigging_plan_attached: (facts) => {
    if (!facts.files.has('rigging_plan')) return 'attachment_missing';
    return hasRoles(facts, 'rigger', 'signaller') ? 'ok' : 'role_missing';
  },
  excavation_shoring_plan: needsFile('excavation_plan'),
  fall_protection_plan: needsFile('fall_protection_plan'),
  no_conflict: ({ unacknowledgedConflicts }) =>
    unacknowledgedConflicts === 0 ? 'ok' : 'conflict_unacknowledged',
};

const PASSING: ReadonlySet<PtwCheckDetail> = new Set(['ok', 'induction_attested']);

export function evaluatePermitChecks(type: PtwType, facts: PermitFacts, now: Date): CheckResult[] {
  return type.checks.map((key) => {
    const detail = CHECKS[key](facts, now);
    return { key, detail, passed: PASSING.has(detail) };
  });
}
