/**
 * Permission strings document control checks, as constants so no module spells one inline.
 * Every string is a `resource:action` of the spec 01 §3.3 catalogue (`@pm/policy` `PERMISSIONS`);
 * the API test `document-control.permissions.test.ts` fails if one is not in the catalogue.
 * More strings are added by the slices that use them, after the permission catalogue request
 * (P-CAT) has landed them.
 */
export const DOCUMENT_CONTROL_PERMISSIONS = {
  /** Open the document register. */
  viewRegister: 'drawing:view',
  viewSubmittals: 'submittal:view',
  createSubmittal: 'submittal:create',
} as const;
