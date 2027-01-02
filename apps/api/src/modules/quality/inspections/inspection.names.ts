/** The names a screen shows in place of ids: the place, the work package and the companies. */
import type { InspectionNode } from '@pm/contracts';
import { inArray } from 'drizzle-orm';
import { organisations } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

const missing = (id: string): InspectionNode => ({
  id,
  code: '',
  nameEn: '',
  nameAr: null,
  parents: [],
});

export function lookup(nodes: readonly { readonly node: InspectionNode }[]) {
  const byId = new Map(nodes.map(({ node }) => [node.id, node]));
  return (id: string): InspectionNode => byId.get(id) ?? missing(id);
}

export interface CompanyName {
  readonly nameEn: string;
  readonly nameAr: string | null;
}

export async function companyNames(
  tx: TenantTransaction,
  ids: readonly string[],
): Promise<(id: string) => CompanyName> {
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select({
            id: organisations.id,
            nameEn: organisations.legalNameEn,
            nameAr: organisations.legalNameAr,
          })
          .from(organisations)
          .where(inArray(organisations.id, [...new Set(ids)]));
  const byId = new Map(rows.map(({ id, ...name }) => [id, name]));
  return (id) => byId.get(id) ?? { nameEn: '', nameAr: null };
}
