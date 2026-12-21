import { z } from 'zod';

/**
 * The ten party types that get a dashboard in R1 (dashboards design §2.4, L-044).
 * Record-only parties (labs, TPI, authorities, banks, insurer) have no dashboard.
 *
 * UNVERIFIED: `mep_consultant` (RULINGS §1) is not in the design §2.4 table, so it
 * has no template yet. Add it here when the design names its widgets.
 */
export const DASHBOARD_PARTY_TYPES = [
  'developer',
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'supervision_consultant',
  'design_subconsultant',
  'enabling_contractor',
  'main_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
] as const;
export const dashboardPartyTypeSchema = z.enum(DASHBOARD_PARTY_TYPES);
export type DashboardPartyType = z.infer<typeof dashboardPartyTypeSchema>;
