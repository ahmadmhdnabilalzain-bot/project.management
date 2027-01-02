/** The fields of the company a `party_approval` proposes (M23-8), in the order they are shown. */
export const PROPOSED_COMPANY_FIELDS = [
  'proposedAs',
  'companyName',
  'tradeLicenceNo',
  'companyClassification',
  'approvedActivities',
  'companyReferences',
  'municipalityNote',
] as const;
export type ProposedCompanyField = (typeof PROPOSED_COMPANY_FIELDS)[number];

/**
 * The fields that hold something. A signature covers only these, so that what was signed on every
 * other kind of submittal reads exactly as it did.
 */
export function proposedCompanyOf(
  revision: Readonly<Record<ProposedCompanyField, string | null>>,
): Partial<Record<ProposedCompanyField, string>> {
  return Object.fromEntries(
    PROPOSED_COMPANY_FIELDS.flatMap((field) => {
      const value = revision[field];
      return value === null ? [] : [[field, value]];
    }),
  );
}
