import { z } from 'zod';
import { BLOCKER_CAUSE_CLASSES } from '../blockers/constants.js';
import { moneyFreeText } from '../money-guard/zod.js';
import { AUTHORITY_KINDS } from '../tenancy/party-catalogue.js';
import { MAX_DSR_TEXT_LENGTH } from './report-values.js';

/** What held the work up (design 03 section 3.1, `dsr_hindrances`). */
export const HINDRANCE_CATEGORIES = [
  'access',
  'information',
  'material',
  'authority',
  'weather',
  'third_party',
  'employer_instruction',
] as const;

export const HINDRANCE_NEUTRAL_CAUSES = ['weather', 'force_majeure', 'other'] as const;

/** More than the weather summary names: heat and wind stop work without a station event. */
export const HINDRANCE_WEATHER_EVENTS = [
  'rain',
  'sandstorm',
  'extreme_heat',
  'wind',
  'fog',
  'thunderstorm',
] as const;

export const HINDRANCE_LIMITS = { perReport: 200, trades: 30, idle: 10_000 } as const;

interface HindranceFacts {
  readonly category: string;
  readonly causeClass: string;
  readonly neutralCause: string | null;
  readonly causeAuthorityKind: string | null;
  readonly weatherEvent: string | null;
  readonly hoursLost: number | null;
  readonly startAt: string;
  readonly endAt: string | null;
}

export interface HindranceFault {
  readonly field: keyof HindranceFacts;
  readonly message: string;
}

/**
 * The first thing about a hindrance that contradicts another. The cause class is evidence only: it
 * blames nobody (L-045). The database holds the same rules.
 */
export function hindranceFault(facts: HindranceFacts): HindranceFault | null {
  const fault = (field: HindranceFault['field'], message: string) => ({ field, message });
  if (facts.endAt !== null && Date.parse(facts.endAt) < Date.parse(facts.startAt)) {
    return fault('endAt', 'the end is not before the start');
  }
  if ((facts.causeClass === 'neutral') !== (facts.neutralCause !== null)) {
    return fault('neutralCause', 'a neutral cause, and only a neutral one, says which');
  }
  if ((facts.causeClass === 'authority') !== (facts.causeAuthorityKind !== null)) {
    return fault('causeAuthorityKind', 'an authority cause, and only that, names the kind');
  }
  if (facts.category === 'authority' && facts.causeClass !== 'authority') {
    return fault('causeClass', 'a hindrance by an authority has that cause');
  }
  if (facts.category !== 'weather') return null;
  if (facts.weatherEvent === null) return fault('weatherEvent', 'say what the weather did');
  if (facts.hoursLost === null) return fault('hoursLost', 'say how many working hours stopped');
  return facts.neutralCause === 'weather'
    ? null
    : fault('neutralCause', 'weather is a neutral cause of its own');
}

const words = moneyFreeText(z.string().trim().min(1).max(MAX_DSR_TEXT_LENGTH));
const tradeCode = moneyFreeText(z.string().trim().min(1).max(40));
const hoursLost = z.number().min(0).max(24).multipleOf(0.1);
const idle = z.number().int().min(0).max(HINDRANCE_LIMITS.idle);

/** The values of a hindrance an amendment may correct: everything but its place and its trades. */
export const hindranceValues = {
  category: z.enum(HINDRANCE_CATEGORIES),
  description: words,
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime().nullable(),
  hoursLost: hoursLost.nullable(),
  crewIdleCount: idle,
  causeClass: z.enum(BLOCKER_CAUSE_CLASSES),
  neutralCause: z.enum(HINDRANCE_NEUTRAL_CAUSES).nullable(),
  causeAuthorityKind: z.enum(AUTHORITY_KINDS).nullable(),
  weatherEvent: z.enum(HINDRANCE_WEATHER_EVENTS).nullable(),
};

const requestFields = {
  ...hindranceValues,
  endAt: hindranceValues.endAt.default(null),
  hoursLost: hindranceValues.hoursLost.default(null),
  crewIdleCount: idle.default(0),
  neutralCause: hindranceValues.neutralCause.default(null),
  causeAuthorityKind: hindranceValues.causeAuthorityKind.default(null),
  weatherEvent: hindranceValues.weatherEvent.default(null),
  lang: z.enum(['en', 'ar']).default('en'),
  locationId: z.uuid().nullable().default(null),
  tradeCodes: z
    .array(tradeCode)
    .max(HINDRANCE_LIMITS.trades)
    .refine((codes) => new Set(codes).size === codes.length, { error: 'Name each trade once.' })
    .default([]),
};

const coherent = (facts: HindranceFacts, context: z.RefinementCtx): void => {
  const fault = hindranceFault(facts);
  if (fault !== null) {
    context.addIssue({ code: 'custom', path: [fault.field], message: fault.message });
  }
};

export const addDsrHindranceRequestSchema = z
  .strictObject({ clientId: z.uuid().optional(), ...requestFields })
  .superRefine(coherent);
export type AddDsrHindranceRequest = z.infer<typeof addDsrHindranceRequestSchema>;

export const updateDsrHindranceRequestSchema = z.strictObject(requestFields).superRefine(coherent);
export type UpdateDsrHindranceRequest = z.infer<typeof updateDsrHindranceRequestSchema>;

export const dsrHindranceSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid().nullable(),
  category: z.enum(HINDRANCE_CATEGORIES),
  description: z.string(),
  lang: z.enum(['en', 'ar']),
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime().nullable(),
  hoursLost: z.number().nullable(),
  crewIdleCount: z.number().int(),
  causeClass: z.enum(BLOCKER_CAUSE_CLASSES),
  neutralCause: z.enum(HINDRANCE_NEUTRAL_CAUSES).nullable(),
  causeAuthorityKind: z.enum(AUTHORITY_KINDS).nullable(),
  weatherEvent: z.enum(HINDRANCE_WEATHER_EVENTS).nullable(),
  locationId: z.uuid().nullable(),
  tradeCodes: z.array(z.string()),
  rowVersion: z.number().int(),
});
export type DsrHindrance = z.infer<typeof dsrHindranceSchema>;
