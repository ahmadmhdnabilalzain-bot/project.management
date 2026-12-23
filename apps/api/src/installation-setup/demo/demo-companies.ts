/**
 * The companies of the demo project: `docs/design/demo-seed/02-parties.yaml` without the host,
 * which is the installation's own company, and without the authorities. A test compares the two.
 * A trade the appointment rules do not list is recorded as `other`.
 */
import type { PartyType } from '@pm/contracts';

export interface DemoCompany {
  readonly ref: string;
  readonly name: string;
  readonly shortCode: string;
  readonly partyType: PartyType;
  readonly accessMode: 'user' | 'record_only';
  readonly specialism: string | null;
}

const company = (
  ref: string,
  name: string,
  shortCode: string,
  partyType: PartyType,
  accessMode: DemoCompany['accessMode'],
  specialism: string | null = null,
): DemoCompany => ({ ref, name, shortCode, partyType, accessMode, specialism });

export const DEMO_HOST_REF = 'dev-cedar-plateau';

export const DEMO_COMPANIES: readonly DemoCompany[] = [
  company('pmc-northgate', 'Northgate Project Controls LLC', 'NPC', 'pmc', 'user'),
  company('qs-brasswell', 'Brasswell Cost Consultants', 'BCC', 'cost_consultant', 'user'),
  company('lead-alder-finch', 'Alder and Finch Architects', 'AFA', 'lead_consultant', 'user'),
  company(
    'struct-ridgeline',
    'Ridgeline Structural Engineers',
    'RSE',
    'design_subconsultant',
    'user',
    'structural',
  ),
  company('sup-keystone', 'Keystone Site Supervision', 'KSS', 'supervision_consultant', 'user'),
  company('gc-ironbark', 'Ironbark Contracting LLC', 'IC', 'main_contractor', 'user'),
  company(
    'nsc-sentinel-vision',
    'Sentinel Vision Security Systems LLC',
    'SVSS',
    'nominated_subcontractor',
    'record_only',
    'other',
  ),
  company(
    'dom-meadowlark-ceilings',
    'Meadowlark Ceilings and Partitions LLC',
    'MCP',
    'domestic_subcontractor',
    'record_only',
    'fit_out',
  ),
  company('mep-palmcool', 'Palmcool Building Services LLC', 'PBS', 'main_contractor', 'user'),
  company(
    'mepc-cobalt-grove',
    'Cobalt Grove Engineering Consultants',
    'CGEC',
    'mep_consultant',
    'user',
  ),
  company(
    'dom-emberline-fire',
    'Emberline Fire Protection LLC',
    'EFP',
    'domestic_subcontractor',
    'record_only',
    'other',
  ),
  company(
    'dom-quillon-hvac',
    'Quillon Climate Systems LLC',
    'QCS',
    'domestic_subcontractor',
    'record_only',
    'mep',
  ),
  company(
    'dom-bluewren-plumbing',
    'Bluewren Plumbing and Drainage LLC',
    'BPD',
    'domestic_subcontractor',
    'record_only',
    'mep',
  ),
  company(
    'dom-amberfield-boards',
    'Amberfield Switchgear and Panels LLC',
    'ASP',
    'domestic_subcontractor',
    'record_only',
    'mep',
  ),
  company(
    'nsc-skyhollow-lifts',
    'Skyhollow Vertical Transport LLC',
    'SVT',
    'nominated_subcontractor',
    'record_only',
    'other',
  ),
  company(
    'dom-glasswing-facade',
    'Glasswing Facade Systems LLC',
    'GFS',
    'domestic_subcontractor',
    'record_only',
    'facade',
  ),
  company(
    'dom-tidemark-wp',
    'Tidemark Waterproofing LLC',
    'TW',
    'domestic_subcontractor',
    'record_only',
    'other',
  ),
  company(
    'sup-tidewater-electrical',
    'Tidewater Electrical Supplies',
    'TES',
    'supplier',
    'record_only',
  ),
  company('sup-sandridge-steel', 'Sandridge Steel Trading', 'SST', 'supplier', 'record_only'),
  company('sup-coral-boards', 'Coral Boards and Tiles Trading', 'CBTT', 'supplier', 'record_only'),
  company('lab-terra-check', 'Terra Check Materials Testing', 'TCMT', 'testing_lab', 'record_only'),
];
