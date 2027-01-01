// The five contracts of the register walk: what each is worth and who may read it. Shared with the
// acceptance walk, which looks for the same amounts everywhere else.

export type Party = 'client' | 'consultant' | 'main' | 'second';

/** Amounts in whole dirhams that nothing else in the product could produce. */
export const CONTRACTS = {
  main: { title: 'Main works', sum: 84_111_111 },
  services: { title: 'Building services', sum: 36_222_222 },
  lead: { title: 'Lead consultancy', sum: 4_333_333 },
  facade: { title: 'Facade subcontract', sum: 5_444_444 },
  climate: { title: 'Climate subcontract', sum: 2_555_555 },
} as const;
export type Name = keyof typeof CONTRACTS;
export const NAMES = Object.keys(CONTRACTS) as Name[];

/** Who is sent which amount (RULINGS §14, L-062): both contracting parties, with the right. */
export const SEES: Readonly<Record<Party, readonly Name[]>> = {
  client: ['main', 'services', 'lead'],
  // The consultancy is the consultant's own, and still no consultant role reads an amount in R1.
  consultant: [],
  main: ['main', 'facade'],
  second: ['services', 'climate'],
};
