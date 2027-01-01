import { z } from 'zod';

/**
 * The party types the dashboard catalogue knows (dashboards design §2.4, L-044, and
 * `mep_consultant` from PARTIES.md 2.2). The subcontractors are named so that the money rules can
 * speak about them; since L-061 they have no login and so no template. Other record-only parties
 * (labs, TPI, authorities, banks, insurer) are not here.
 */
export const DASHBOARD_PARTY_TYPES = [
  'developer',
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'mep_consultant',
  'supervision_consultant',
  'design_subconsultant',
  'enabling_contractor',
  'main_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
] as const;
export const dashboardPartyTypeSchema = z.enum(DASHBOARD_PARTY_TYPES);
export type DashboardPartyType = z.infer<typeof dashboardPartyTypeSchema>;
