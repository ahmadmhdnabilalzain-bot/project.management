import type { Database } from '../../platform/database/database.js';
import { type HeadcountRow, RosterRepository } from './roster.repository.js';

/** The published counts of one day. No field can hold a person. */
export interface DeployedHeadcount {
  readonly day: string;
  readonly companies: {
    organisationId: string;
    deployed: number;
    trades: { tradeCode: string | null; deployed: number }[];
  }[];
  readonly others: { deployed: number } | null;
  readonly total: { deployed: number };
  readonly incomplete: boolean;
}

/**
 * For any party that may see counts. No party is bound, so this transaction can read no named
 * row; the database function returns the pooled numbers.
 */
export async function readDeployedHeadcount(
  database: Pick<Database, 'withScope'>,
  tenantId: string,
  projectId: string,
): Promise<DeployedHeadcount> {
  const repository = new RosterRepository();
  const { day, rows } = await database.withScope({ tenantId, projectId }, (tx) =>
    repository.readHeadcount(tx),
  );
  return toHeadcount(day, rows);
}

/** Shapes the published cells. It can only add them up: what is pooled was decided in the database. */
export function toHeadcount(day: string, rows: readonly HeadcountRow[]): DeployedHeadcount {
  const companies = new Map<string, DeployedHeadcount['companies'][number]>();
  let others: DeployedHeadcount['others'] = null;
  let incomplete = false;
  for (const { rowKind, organisationId, tradeCode, deployed } of rows) {
    if (rowKind === 'incomplete') {
      incomplete = true;
    } else if (rowKind === 'others') {
      others = { deployed };
    } else {
      if (organisationId === null) throw new Error('A company cell has no organisation.');
      const company = companies.get(organisationId) ?? { organisationId, deployed: 0, trades: [] };
      company.deployed += deployed;
      company.trades.push({ tradeCode, deployed });
      companies.set(organisationId, company);
    }
  }
  const published = [...companies.values()];
  const total = published.reduce((sum, company) => sum + company.deployed, others?.deployed ?? 0);
  return { day, companies: published, others, total: { deployed: total }, incomplete };
}
