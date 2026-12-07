import { z } from 'zod';

export const EMIRATE_CODES = [
  'abu_dhabi',
  'dubai',
  'sharjah',
  'ajman',
  'umm_al_quwain',
  'ras_al_khaimah',
  'fujairah',
] as const;
export const emirateCodeSchema = z.enum(EMIRATE_CODES);
export type EmirateCode = z.infer<typeof emirateCodeSchema>;

const slugSchema = z.string().regex(/^[a-z][a-z0-9_]*$/u, {
  error: 'must be lower-case letters, digits and underscores, starting with a letter',
});

/**
 * Where a rule applies (ADR-0006): the federal level, one emirate, or a free zone
 * (such as DDA or Trakhees) that sits inside an emirate.
 */
export const jurisdictionSchema = z.discriminatedUnion('level', [
  z.strictObject({ level: z.literal('federal') }),
  z.strictObject({ level: z.literal('emirate'), emirate: emirateCodeSchema }),
  z.strictObject({
    level: z.literal('free_zone'),
    code: slugSchema,
    emirate: emirateCodeSchema,
  }),
]);
export type Jurisdiction = z.infer<typeof jurisdictionSchema>;

export const federal: Jurisdiction = { level: 'federal' };
export const emirate = (code: EmirateCode): Jurisdiction => ({ level: 'emirate', emirate: code });
export const freeZone = (inEmirate: EmirateCode, code: string): Jurisdiction => ({
  level: 'free_zone',
  code,
  emirate: inEmirate,
});

/** Canonical, comparable id: `federal`, `emirate:dubai`, `free_zone:dubai:example_zone`. */
export function jurisdictionId(jurisdiction: Jurisdiction): string {
  switch (jurisdiction.level) {
    case 'federal':
      return 'federal';
    case 'emirate':
      return `emirate:${jurisdiction.emirate}`;
    case 'free_zone':
      return `free_zone:${jurisdiction.emirate}:${jurisdiction.code}`;
  }
}

/**
 * The jurisdictions whose rules can apply, most specific first:
 * free zone, then its emirate, then federal.
 */
export function jurisdictionChain(jurisdiction: Jurisdiction): readonly Jurisdiction[] {
  switch (jurisdiction.level) {
    case 'federal':
      return [federal];
    case 'emirate':
      return [jurisdiction, federal];
    case 'free_zone':
      return [jurisdiction, emirate(jurisdiction.emirate), federal];
  }
}

/** True when `descendant` is strictly more specific than `ancestor` and inside it. */
export function isMoreSpecificWithin(descendant: Jurisdiction, ancestor: Jurisdiction): boolean {
  const ancestorId = jurisdictionId(ancestor);
  const chain = jurisdictionChain(descendant);
  return (
    jurisdictionId(descendant) !== ancestorId && chain.some((j) => jurisdictionId(j) === ancestorId)
  );
}
