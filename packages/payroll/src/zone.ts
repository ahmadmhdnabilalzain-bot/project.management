/**
 * DIFC and ADGM have employment laws of their own, and there is no checked rule pack for either.
 * A registry asked for their rules would answer with the federal ones, so pay is refused here.
 */
export const UNSUPPORTED_ZONES = ['difc', 'adgm'] as const;

/** The parts of a rule jurisdiction (`@pm/rules`) that decide which employment law applies. */
export interface ProjectZone {
  readonly level: 'federal' | 'emirate' | 'free_zone';
  readonly code?: string;
}

export function isUnsupportedZone({ level, code }: ProjectZone): boolean {
  return level === 'free_zone' && (UNSUPPORTED_ZONES as readonly string[]).includes(code ?? '');
}
