import type { SeedTradeCode } from '../roster/index.js';

/** The job of a demo worker, by trade: it is what the required documents follow. */
export const DEMO_JOB_OF_TRADE: Readonly<Record<SeedTradeCode, string>> = {
  mason: 'labourer',
  carpenter: 'labourer',
  steel_fixer: 'labourer',
  general_labourer: 'labourer',
  ceiling_fixer: 'labourer',
  duct_fabricator: 'labourer',
  glazing_installer: 'labourer',
  lift_installer: 'labourer',
  waterproofing_applicator: 'labourer',
  tower_crane_operator: 'crane_operator',
  rigger: 'rigger',
  mewp_operator: 'mewp_operator',
  electrician: 'electrician',
  pipefitter: 'plumber',
  plumber: 'plumber',
  hvac_technician: 'hvac_technician',
  fire_systems_technician: 'fire_technician',
};

/** The job of a demo person who signs in, by persona id of `02-parties.yaml`. */
export const DEMO_JOB_OF_PERSONA: Readonly<Record<string, string>> = {
  'u-sami': 'project_director',
  'u-nadia': 'project_manager',
  'u-tariq': 'project_director',
  'u-mei': 'project_manager',
  'u-hana': 'quantity_surveyor',
  'u-rashid': 'quantity_surveyor',
  'u-anouk': 'project_engineer',
  'u-yusuf': 'document_controller',
  'u-ines': 'site_engineer',
  'u-brahim': 'document_controller',
  'u-corin': 'mep_engineer',
  'u-leyla': 'document_controller',
  'u-ibrahim': 'site_engineer',
  'u-salma': 'site_engineer',
  'u-faris': 'project_manager',
  'u-omar': 'planner',
  'u-dina': 'document_controller',
  'u-moussa': 'foreman',
  'u-reema': 'project_manager',
  'u-tomas': 'mep_engineer',
  'u-priya': 'document_controller',
  'u-haruna': 'document_controller',
};
