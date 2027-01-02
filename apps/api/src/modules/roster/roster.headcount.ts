import type { Database } from '../../platform/database/database.js';
import { type HeadcountNames, type HeadcountRow, RosterRepository } from './roster.repository.js';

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

/** The same counts with what each company and trade is called. */
export type NamedHeadcount = Omit<DeployedHeadcount, 'companies'> & {
  readonly companies: {
    organisationId: string;
    nameEn: string;
    nameAr: string | null;
    deployed: number;
    trades: {
      tradeCode: string | null;
      nameEn: string | null;
      nameAr: string | null;
      deployed: number;
    }[];
  }[];
};

/**
 * For any party that may see counts. No party is bound, so this transaction can read no named
 * row; the database function returns the pooled numbers.
 */
export async function readDeployedHeadcount(
  database: Pick<Database, 'withScope'>,
  tenantId: string,
  projectId: string,
): Promise<NamedHeadcount> {
  const repository = new RosterRepository();
  return database.withScope({ tenantId, projectId }, async (tx) => {
    const { day, rows } = await repository.readHeadcount(tx);
    const counts = toHeadcount(day, rows);
    const names = await repository.readNames(
      tx,
      counts.companies.map((company) => company.organisationId),
      rows.flatMap(({ tradeCode }) => (tradeCode === null ? [] : [tradeCode])),
    );
    return withNames(counts, names);
  });
}

/** `tradeCode` null is "other trades", which the screen names itself. */
export function withNames(counts: DeployedHeadcount, names: HeadcountNames): NamedHeadcount {
  const companies = counts.companies.map((company) => {
    const name = names.companies.get(company.organisationId);
    if (name === undefined) throw new Error('A published company has no record.');
    return {
      ...company,
      ...name,
      trades: company.trades.map((trade) => {
        const known = trade.tradeCode === null ? undefined : names.trades.get(trade.tradeCode);
        return { ...trade, nameEn: known?.nameEn ?? null, nameAr: known?.nameAr ?? null };
      }),
    };
  });
  return { ...counts, companies };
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
