/**
 * W19, labour by company and trade (L61-WIDGET): the published counts of the headcount route with
 * names on them. It never reads a worker, and the caller's own live counts are not part of it.
 */
import { LABOUR_WIDGET_COMPANIES, type LabourWidget } from '@pm/contracts';
import { decide, type DecideOptions } from '@pm/policy';
import { inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { organisations } from '../../platform/database/schema/index.js';
import type { WidgetProvider, WidgetRequest } from '../dashboards/widget-provider.js';
import { tradeNames } from '../roster/index.js';
import { type PublishedHeadcount, readPublishedHeadcount } from './headcount.read.js';
import { headcountOf } from './headcount.resource.js';

async function names(
  database: ScopedDatabase,
  tenantId: string,
  projectId: string,
  organisationIds: readonly string[],
) {
  return database.withScope({ tenantId, projectId }, async (tx) => {
    const companies = await tx
      .select({
        id: organisations.id,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(organisations)
      .where(inArray(organisations.id, [...organisationIds]));
    return {
      companies: new Map(companies.map(({ id, ...name }) => [id, name])),
      trades: await tradeNames(tx),
    };
  });
}

/** The counts as the card shows them: the largest company first, and no more than it has room for. */
export function toLabourWidget(
  counts: PublishedHeadcount,
  known: Awaited<ReturnType<typeof names>>,
): LabourWidget {
  const companies = counts.companies
    .toSorted((a, b) => b.deployed - a.deployed)
    .map(({ organisationId, trades, ...numbers }) => {
      const company = known.companies.get(organisationId);
      if (company === undefined) throw new Error('A counted company has no name.');
      return {
        organisationId,
        ...company,
        ...numbers,
        trades: trades.map(({ tradeCode, deployed }) => {
          const trade = tradeCode === null ? undefined : known.trades.get(tradeCode);
          return { nameEn: trade?.nameEn ?? null, nameAr: trade?.nameAr ?? null, deployed };
        }),
      };
    });
  return {
    day: counts.day,
    asOf: counts.asOf,
    total: counts.total,
    companies: companies.slice(0, LABOUR_WIDGET_COMPANIES),
    hasMore: companies.length > LABOUR_WIDGET_COMPANIES,
    others: counts.others,
    incomplete: counts.incomplete,
    presenceIncomplete: counts.presenceIncomplete,
  };
}

export function labourWidget(database: ScopedDatabase, policy: DecideOptions = {}): WidgetProvider {
  return {
    widgetId: 'W19',
    accepts: [],
    // The headcount route's own decision: a count over the whole project, with no limits by part.
    admits: (principal, projectId) =>
      decide({
        principal,
        permission: 'attendance_headcount:view',
        resource: headcountOf(principal, projectId),
        options: policy,
      }).effect === 'allow',
    read: async ({ principal, projectId }: WidgetRequest) => {
      const { tenantId } = principal;
      const counts = await readPublishedHeadcount(database, tenantId, projectId);
      const ids = counts.companies.map((company) => company.organisationId);
      return toLabourWidget(counts, await names(database, tenantId, projectId, ids));
    },
  };
}
