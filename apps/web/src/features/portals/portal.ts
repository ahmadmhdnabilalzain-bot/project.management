import { partyClassOf, partyTypeSchema } from '@pm/contracts';

/** The three portals of a project (L-061, RULINGS §14). */
export const PORTALS = ['client', 'consultant', 'contractor'] as const;
export type Portal = (typeof PORTALS)[number];

const PORTAL_OF_CLASS = {
  developer: 'client',
  consultant: 'consultant',
  contractor: 'contractor',
} as const satisfies Record<string, Portal>;

/**
 * The portal of a party type, if it has one. It is a look and a destination: nothing here, and
 * nothing that reads it, decides what a person may see or do. The server decides that per request.
 */
export function portalOf(partyType: string): Portal | undefined {
  const known = partyTypeSchema.safeParse(partyType);
  if (!known.success) return undefined;
  const partyClass = partyClassOf(known.data);
  return partyClass in PORTAL_OF_CLASS
    ? PORTAL_OF_CLASS[partyClass as keyof typeof PORTAL_OF_CLASS]
    : undefined;
}
