import type { OrgChartCompany } from '@pm/contracts';

export const GROUPS = ['client', 'consultant', 'contractor', 'subcontractor', 'other'] as const;
export type Group = (typeof GROUPS)[number];

const GROUP_OF: Readonly<Record<string, Group>> = {
  developer: 'client',
  pmc: 'consultant',
  cost_consultant: 'consultant',
  lead_consultant: 'consultant',
  mep_consultant: 'consultant',
  design_subconsultant: 'consultant',
  supervision_consultant: 'consultant',
  main_contractor: 'contractor',
  enabling_contractor: 'contractor',
  nominated_subcontractor: 'subcontractor',
  domestic_subcontractor: 'subcontractor',
};

/** The companies in the order the chart reads: who builds for whom, from the client down. */
export function grouped(companies: readonly OrgChartCompany[]) {
  return GROUPS.map((group) => ({
    group,
    companies: companies.filter((one) => (GROUP_OF[one.partyType] ?? 'other') === group),
  })).filter((one) => one.companies.length > 0);
}
