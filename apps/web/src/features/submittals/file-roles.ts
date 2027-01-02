import type { SubmittalFileRole, SubmittalKind } from '@pm/contracts';

/**
 * The file roles each kind of submittal takes, so that only those are offered. The same table as
 * the API's `FILE_ROLES_OF_KIND`; it belongs in `@pm/contracts`, and the server decides either way.
 */
export const FILE_ROLES_OF_KIND: Readonly<Record<SubmittalKind, readonly SubmittalFileRole[]>> = {
  mas: ['datasheet', 'compliance_statement', 'test_report', 'sample_photo', 'supporting'],
  shop_drawing: ['primary', 'compliance_statement', 'supporting'],
  method_statement: ['primary', 'hazard_summary', 'compliance_statement', 'supporting'],
  rams: ['primary', 'hazard_summary', 'compliance_statement', 'supporting'],
  drawing: ['primary', 'supporting'],
  specification: ['primary', 'compliance_statement', 'supporting'],
  material_sample: ['sample_submitted', 'datasheet', 'test_report', 'supporting'],
  party_approval: ['primary', 'supporting'],
};

/** The kinds whose primary file is a drawing. */
export const isDrawingKind = (kind: SubmittalKind): boolean =>
  kind === 'shop_drawing' || kind === 'drawing';

/** The kinds whose primary file is a document rather than a drawing. */
const DOCUMENT_KINDS: ReadonlySet<SubmittalKind> = new Set([
  'method_statement',
  'rams',
  'specification',
]);

/** The translation key of a role on a record of this kind. */
export const fileRoleKey = (kind: SubmittalKind | undefined, role: SubmittalFileRole) => {
  if (role === 'primary' && kind === 'party_approval') {
    return 'submittals.files.roles.tradeLicence' as const;
  }
  return role === 'primary' && kind !== undefined && DOCUMENT_KINDS.has(kind)
    ? ('submittals.files.roles.mainDocument' as const)
    : (`submittals.files.roles.${role}` as const);
};
