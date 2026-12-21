import type { DashboardPartyType } from './parties.js';

/**
 * Which party types may be shown each CON widget (dashboards design §2.4 columns,
 * RULINGS §2 and L-039). A CON widget with no entry here fails the catalogue lint, so a
 * new commercial widget cannot be registered without a decision about who sees it.
 *
 * A party that is not listed never gets the widget in a template. The lint also
 * rejects the parties below regardless of what is listed.
 */
export type CommercialAudience = Readonly<Record<string, readonly DashboardPartyType[]>>;

export const COMMERCIAL_AUDIENCE: CommercialAudience = {
  W13: ['developer'],
  W14: [
    'developer',
    'pmc',
    'cost_consultant',
    'enabling_contractor',
    'main_contractor',
    'nominated_subcontractor',
    'domestic_subcontractor',
  ],
  W15: ['developer', 'pmc', 'cost_consultant', 'main_contractor'],
  W17: ['cost_consultant', 'main_contractor'],
  W18: ['main_contractor', 'nominated_subcontractor'],
  W20: ['main_contractor'],
  W26: ['developer'],
  W30: ['cost_consultant', 'main_contractor'],
};

/**
 * Consultants whose role never includes contract money in R1 (design §2.4: "none"). Design
 * and supervision consultants see no commercial widget at all.
 */
export const COMMERCIAL_FORBIDDEN_PARTIES: readonly DashboardPartyType[] = [
  'lead_consultant',
  'supervision_consultant',
  'design_subconsultant',
];

/**
 * Subcontract money never reaches the client or the consultant (RULINGS §2, L-039).
 * W18 is the subcontract status table, so the owner side never gets it.
 */
export const COMMERCIAL_FORBIDDEN_BY_WIDGET: Readonly<
  Record<string, readonly DashboardPartyType[]>
> = {
  W18: ['developer', 'pmc', 'cost_consultant'],
};
