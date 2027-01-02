/**
 * The closed vocabulary of permits to work (design `docs/design/04-hse-core.md` §2.2, §3.1, §4.1;
 * spec 04 §5.5). The lead times, signature counts and check lists are product defaults, not
 * statutory values (design §9).
 */
export const PTW_TYPE_KEYS = [
  'hot_works',
  'confined_space',
  'work_at_height',
  'deep_excavation',
  'lifting',
  'live_electrical',
] as const;
export type PtwTypeKey = (typeof PTW_TYPE_KEYS)[number];

export const PTW_CHECK_KEYS = [
  'rams_attached',
  'team_listed',
  'isolation_confirmed',
  'hot_work_area_cleared',
  'gas_test_within_limit',
  'rescue_plan_attached',
  'rigging_plan_attached',
  'excavation_shoring_plan',
  'fall_protection_plan',
  'no_conflict',
] as const;
export type PtwCheckKey = (typeof PTW_CHECK_KEYS)[number];

/** Why a check failed, or on what it passed. Never free text and never a name. */
export const PTW_CHECK_DETAILS = [
  'ok',
  /** The team passed on the holder's declaration: no induction register has confirmed it. */
  'induction_attested',
  'induction_invalid',
  'team_empty',
  'role_missing',
  'attachment_missing',
  'reading_missing',
  'reading_stale',
  'reading_over_limit',
  'limit_not_configured',
  'conflict_unacknowledged',
] as const;
export type PtwCheckDetail = (typeof PTW_CHECK_DETAILS)[number];

export const PTW_TEAM_ROLES = [
  'team',
  'fire_watch',
  'rigger',
  'signaller',
  'entrant',
  'standby',
  'crane_operator',
] as const;
export type PtwTeamRole = (typeof PTW_TEAM_ROLES)[number];

/** The files a permit can name. Each is a scanned attachment of that permit. */
export const PTW_FILE_ROLES = [
  'rams',
  'rigging_plan',
  'rescue_plan',
  'isolation_certificate',
  'excavation_plan',
  'fall_protection_plan',
] as const;
export type PtwFileRole = (typeof PTW_FILE_ROLES)[number];

export const PTW_GAS_KINDS = [
  'oxygen',
  'flammable',
  'hydrogen_sulphide',
  'carbon_monoxide',
] as const;
export type PtwGasKind = (typeof PTW_GAS_KINDS)[number];
export const PTW_CONFIRMATION_KINDS = [
  'isolation_confirmed',
  'energisation_approved',
  'hot_work_area_cleared',
] as const;
export type PtwConfirmationKind = (typeof PTW_CONFIRMATION_KINDS)[number];
export const PTW_READING_KINDS = [...PTW_GAS_KINDS, ...PTW_CONFIRMATION_KINDS] as const;
export type PtwReadingKind = (typeof PTW_READING_KINDS)[number];

/** The project's own limits. The product ships no values (design §2.2, R-31). */
export const HSE_LIMIT_KEYS = [
  'gas.oxygen.min',
  'gas.oxygen.max',
  'gas.flammable.max',
  'gas.hydrogen_sulphide.max',
  'gas.carbon_monoxide.max',
  'gas.max_age_minutes',
] as const;
export type HseLimitKey = (typeof HSE_LIMIT_KEYS)[number];

export const PTW_STATUSES = [
  'requested',
  'pending_checks',
  'rejected',
  'issued',
  'authorised',
  'active',
  'renewal_due',
  'suspended',
  'expired',
  'closed',
] as const;
export type PtwStatus = (typeof PTW_STATUSES)[number];
/** `renewal_due` is never stored: it is `active` near its end, judged when it is read. */
export const PTW_STORED_STATUSES = PTW_STATUSES.filter((status) => status !== 'renewal_due');

export interface PtwType {
  readonly key: PtwTypeKey;
  readonly nameEn: string;
  readonly nameAr: string;
  /** Issue and authorise are two signatures by two people. */
  readonly twoRole: boolean;
  /** The request is made at least this many Dubai calendar days before the work starts. */
  readonly leadDays: number;
  /**
   * The longest a permit of this kind lasts, renewals included, counted from its start. After
   * that a new permit is asked for. A product default, not a statutory value.
   */
  readonly maxTotalDays: number;
  readonly checks: readonly PtwCheckKey[];
}

/** Rises with every change to a type, and is stored on each permit and check. */
export const PTW_TYPE_VERSION = 1;
/** One validity period, and one renewal, covers at most this long. */
export const PTW_MAX_VALID_HOURS = 24;
/** A permit becomes renewable this long before its end. */
export const PTW_RENEWAL_WINDOW_HOURS = 12;

const always = ['rams_attached', 'team_listed', 'no_conflict'] as const;

export const PTW_TYPES: Readonly<Record<PtwTypeKey, PtwType>> = {
  hot_works: {
    key: 'hot_works',
    nameEn: 'Hot works',
    nameAr: 'الأعمال الساخنة',
    twoRole: false,
    leadDays: 0,
    maxTotalDays: 7,
    checks: [...always, 'hot_work_area_cleared'],
  },
  confined_space: {
    key: 'confined_space',
    nameEn: 'Confined space entry',
    nameAr: 'دخول الأماكن المحصورة',
    twoRole: true,
    leadDays: 0,
    maxTotalDays: 7,
    checks: [...always, 'gas_test_within_limit', 'rescue_plan_attached'],
  },
  work_at_height: {
    key: 'work_at_height',
    nameEn: 'Working at height',
    nameAr: 'العمل على ارتفاع',
    twoRole: false,
    leadDays: 0,
    maxTotalDays: 7,
    checks: [...always, 'fall_protection_plan'],
  },
  deep_excavation: {
    key: 'deep_excavation',
    nameEn: 'Deep excavation',
    nameAr: 'الحفر العميق',
    twoRole: true,
    leadDays: 1,
    maxTotalDays: 7,
    checks: [...always, 'excavation_shoring_plan'],
  },
  lifting: {
    key: 'lifting',
    nameEn: 'Lifting operations',
    nameAr: 'عمليات الرفع',
    twoRole: true,
    leadDays: 1,
    maxTotalDays: 7,
    checks: [...always, 'rigging_plan_attached'],
  },
  live_electrical: {
    key: 'live_electrical',
    nameEn: 'Live electrical energisation',
    nameAr: 'تشغيل الكهرباء الحية',
    twoRole: true,
    leadDays: 0,
    maxTotalDays: 7,
    checks: [...always, 'isolation_confirmed'],
  },
};

/** Types that may not run in one place at one time (R-27). The relation is symmetric. */
export const PTW_INCOMPATIBLE: readonly (readonly [PtwTypeKey, PtwTypeKey])[] = [
  ['hot_works', 'confined_space'],
  ['hot_works', 'live_electrical'],
  ['lifting', 'work_at_height'],
  ['lifting', 'deep_excavation'],
];

/** What a caller may do with a permit now; the server says, the screen offers no other. */
export const PERMIT_ACTIONS = [
  'edit',
  'record',
  'submit',
  'acknowledge',
  'accept',
  'suspend',
  'lift',
  'close',
  'requestRenewal',
  'renew',
] as const;
export type PermitAction = (typeof PERMIT_ACTIONS)[number];
