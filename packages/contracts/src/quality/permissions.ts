/**
 * Permission strings quality checks, as constants so no module spells one inline. Every string is
 * a `resource:action` of the spec 01 §3.3 catalogue (`@pm/policy` `PERMISSIONS`); the API test
 * `quality.permissions.test.ts` fails if one is not in the catalogue. More strings are added by
 * the slices that use them, after the permission catalogue request (P-CAT) has landed them.
 */
export const QUALITY_PERMISSIONS = {
  /** Open the inspection list (interim, design 04 §3.5: `wir:view`, until the catalogue adds `external_inspection`). */
  viewInspections: 'wir:view',
  /** Open the material inspection list. */
  viewMaterialInspections: 'mir:view',
} as const;
