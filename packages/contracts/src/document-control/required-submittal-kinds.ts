/** What a line of a specification book can ask to be submitted. */
export const REQUIRED_SUBMITTAL_KINDS = [
  'mas',
  'shop_drawing',
  'method_statement',
  'rams',
  'material_sample',
  'drawing',
] as const;
export type RequiredSubmittalKind = (typeof REQUIRED_SUBMITTAL_KINDS)[number];
