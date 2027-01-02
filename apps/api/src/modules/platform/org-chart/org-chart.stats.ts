/**
 * W40, the project organisation at a glance: the companies of the chart and who leads each. It is
 * the chart the caller is answered with, cut to names, roles and companies (L-046): no contact
 * detail leaves by this way.
 */
import { type OrganisationWidget, OVERSIGHT_WIDGET_ROWS, type OrgChart } from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';
import type { OrgChartService } from './org-chart.service.js';

type Company = OrgChart['companies'][number];

/** Seats stand in the order of their roles, so the first one that is held leads the company. */
const rowOf = (company: Company): OrganisationWidget['items'][number] => {
  const held = company.seats.filter((seat) => seat.holders.length > 0);
  const lead = held[0];
  return {
    participantId: company.participantId,
    nameEn: company.nameEn,
    nameAr: company.nameAr,
    leadName: lead?.holders[0]?.name ?? null,
    leadRoleEn: lead === undefined ? null : (lead.titleEn ?? lead.roleNameEn),
    leadRoleAr: lead === undefined ? null : (lead.titleAr ?? lead.roleNameAr),
    positionsHeld: held.length,
  };
};

export function organisationWidget(
  database: ScopedDatabase,
  chart: Pick<OrgChartService, 'chart'>,
): WidgetProvider {
  return scopedWidget('W40', database, async (tx, { principal, projectId }) => {
    const { companies } = await chart.chart(tx, { principal, projectId });
    return {
      companies: companies.length,
      items: companies.slice(0, OVERSIGHT_WIDGET_ROWS).map(rowOf),
      hasMore: companies.length > OVERSIGHT_WIDGET_ROWS,
      link: `/projects/${projectId}/organisation`,
    } satisfies OrganisationWidget;
  });
}
