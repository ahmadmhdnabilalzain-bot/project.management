/** In the order they are shown and asked; each names its label under `setup:references`. */
export const REFERENCE_FIELDS = [
  'plotNumber',
  'area',
  'permitReference',
  'registrationReference',
] as const;
export type ReferenceField = (typeof REFERENCE_FIELDS)[number];
