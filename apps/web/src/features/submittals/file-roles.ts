import type { SubmittalFileRole, SubmittalKind } from '@pm/contracts';

/**
 * The file roles each kind of submittal takes, so that only those are offered. The same table as
 * the API's `FILE_ROLES_OF_KIND`; it belongs in `@pm/contracts`, and the server decides either way.
 */
export const FILE_ROLES_OF_KIND: Readonly<Record<SubmittalKind, readonly SubmittalFileRole[]>> = {
  mas: ['datasheet', 'compliance_statement', 'test_report', 'sample_photo', 'supporting'],
  shop_drawing: ['primary', 'compliance_statement', 'supporting'],
};
