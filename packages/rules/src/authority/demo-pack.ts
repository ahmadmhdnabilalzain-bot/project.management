import { CASTING_WINDOW_KEY, type CastingWindowEntry } from './casting-window-entry.js';
import { sealPack } from '../content-hash.js';
import type { PackManifest } from '../manifest.js';
import { assertValidAuthorityPack, DEMO_TITLE_PREFIX } from './validate-pack.js';
import { REQUIREMENT_SCHEMA_VERSION, type RequirementEntryV1 } from './requirement-entry.js';

/**
 * The demo authority pack. **Synthetic.** Every authority, service and requirement in it is
 * invented for the demo story, uses the `demo.*` authority keys, and is unverified, so a
 * production registry refuses it (`RULE_PACK_UNVERIFIED`). It is not, and must never be shown as,
 * the rules of the Dubai Municipality, Dubai Development Authority, Civil Defence or any real body.
 * Real packs (Appendix A of the design) need a cited, verified source and come in a later change.
 */

type Identity = 'title' | 'kind' | 'evidenceKind' | 'authorityKey' | 'stage';
type EntryOverrides = Pick<RequirementEntryV1, Identity> &
  Partial<Omit<RequirementEntryV1, Identity>>;

const BASE: Omit<RequirementEntryV1, Identity> = {
  schema: REQUIREMENT_SCHEMA_VERSION,
  serviceKey: null,
  gate: null,
  status: 'required',
  appliesWhen: [],
  obtainedBy: { default: 'main_contractor', allowed: ['main_contractor'] },
  referenceRequired: true,
  validityMonths: null,
  needsAcceptance: false,
  dependsOn: [],
  submitGuard: null,
  question: null,
  note: 'DEMO: synthetic entry, not a real requirement.',
};

const entry = (overrides: EntryOverrides): RequirementEntryV1 => ({ ...BASE, ...overrides });
const title = (en: string): RequirementEntryV1['title'] => ({ en: `DEMO: ${en}`, ar: null });

const REQUIREMENTS: Readonly<Record<string, RequirementEntryV1>> = {
  demo_site_registration: entry({
    title: title('Site registration'),
    kind: 'record',
    evidenceKind: 'document',
    authorityKey: 'demo.municipality',
    stage: 'PD',
    gate: 'permit_application',
    obtainedBy: { default: 'developer', allowed: ['developer'] },
  }),
  demo_preliminary_design_approval: entry({
    title: title('Preliminary design approval'),
    kind: 'approval',
    evidenceKind: 'document',
    authorityKey: 'demo.design_authority',
    serviceKey: 'demo.design_authority.preliminary_design',
    stage: 'DS',
    gate: 'permit_application',
    obtainedBy: { default: 'lead_consultant', allowed: ['lead_consultant', 'pmc'] },
    dependsOn: ['demo_site_registration'],
    validityMonths: 12,
  }),
  demo_final_design_approval: entry({
    title: title('Final design approval'),
    kind: 'approval',
    evidenceKind: 'document',
    authorityKey: 'demo.design_authority',
    serviceKey: 'demo.design_authority.final_design',
    stage: 'DS',
    gate: 'permit_application',
    appliesWhen: [{ attr: 'buildingClass', in: ['villa', 'non_villa'] }],
    obtainedBy: {
      default: 'lead_consultant',
      allowed: ['lead_consultant', 'supervision_consultant', 'main_contractor'],
    },
    dependsOn: ['demo_preliminary_design_approval'],
    validityMonths: 12,
  }),
  demo_soil_investigation_report: entry({
    title: title('Soil investigation report'),
    kind: 'record',
    evidenceKind: 'soil_investigation',
    authorityKey: 'demo.municipality',
    stage: 'DS',
    gate: 'permit_application',
    obtainedBy: { default: 'lead_consultant', allowed: ['lead_consultant'] },
    referenceRequired: false,
  }),
  demo_civil_protection_design_approval: entry({
    title: title('Civil protection design approval'),
    kind: 'approval',
    evidenceKind: 'document',
    authorityKey: 'demo.civil_protection',
    stage: 'DS',
    gate: 'permit_application',
    appliesWhen: [{ attr: 'storeysAboveGround', gte: 4 }],
    obtainedBy: { default: 'lead_consultant', allowed: ['lead_consultant'] },
  }),
  demo_utility_connection_noc: entry({
    title: title('Utility connection NOC'),
    kind: 'noc',
    evidenceKind: 'document',
    authorityKey: 'demo.utility_provider',
    stage: 'DS',
    gate: 'permit_application',
    status: 'conditional',
    question: 'Does the plot need a new utility connection?',
    obtainedBy: { default: 'lead_consultant', allowed: ['lead_consultant', 'pmc'] },
  }),
  demo_building_permit: entry({
    title: title('Building permit'),
    kind: 'permit',
    evidenceKind: 'permit',
    authorityKey: 'demo.municipality',
    serviceKey: 'demo.municipality.building_permit',
    stage: 'BC',
    gate: 'site_start',
    submitGuard: 'permit_application',
    obtainedBy: { default: 'main_contractor', allowed: ['lead_consultant', 'main_contractor'] },
    dependsOn: ['demo_final_design_approval'],
    validityMonths: 24,
  }),
  demo_shoring_permit: entry({
    title: title('Shoring permit'),
    kind: 'permit',
    evidenceKind: 'permit',
    authorityKey: 'demo.municipality',
    stage: 'BC',
    gate: 'site_start',
    status: 'conditional',
    appliesWhen: [{ attr: 'basementLevels', gte: 1 }],
    question: 'Does the excavation need shoring?',
  }),
  demo_third_party_inspection_record: entry({
    title: title('Third-party structural inspection record'),
    kind: 'inspection',
    evidenceKind: 'inspection',
    authorityKey: 'demo.civil_protection',
    stage: 'CN',
    gate: 'completion_request',
  }),
  demo_commissioning_inspection: entry({
    title: title('Commissioning inspection record'),
    kind: 'inspection',
    evidenceKind: 'inspection',
    authorityKey: 'demo.civil_protection',
    stage: 'TC',
    gate: 'completion_request',
    dependsOn: ['demo_third_party_inspection_record'],
  }),
  demo_site_safety_notice: entry({
    title: title('Site safety notice'),
    kind: 'record',
    evidenceKind: 'document',
    authorityKey: 'demo.municipality',
    stage: 'CN',
    status: 'informational',
  }),
  demo_completion_certificate: entry({
    title: title('Building completion certificate'),
    kind: 'certificate',
    evidenceKind: 'permit',
    authorityKey: 'demo.municipality',
    stage: 'CP',
    gate: 'handover',
    submitGuard: 'completion_request',
    dependsOn: ['demo_third_party_inspection_record'],
  }),
  demo_utility_final_connection: entry({
    title: title('Permanent utility connection'),
    kind: 'certificate',
    evidenceKind: 'document',
    authorityKey: 'demo.utility_provider',
    stage: 'CP',
    gate: 'handover',
  }),
};

export const DEMO_AUTHORITY_PACK_ID = 'demo-authority-requirements';

/** Today's date is not read: the pack is effective from a fixed day so its content hash is stable. */
export const DEMO_AUTHORITY_PACK: PackManifest = sealPack({
  pack_id: DEMO_AUTHORITY_PACK_ID,
  title: `${DEMO_TITLE_PREFIX}: synthetic authority requirements, not the rules of any real authority`,
  jurisdiction: { level: 'emirate', emirate: 'dubai' },
  version: '1.0.0',
  effective_from: '2026-01-01',
  sources: [
    {
      id: 'demo-synthetic',
      title: 'Synthetic demo data',
      issuer: 'Invented for the demo. No real authority.',
      url: 'https://example.com/synthetic-demo-authority-pack',
      retrieved_on: '2026-12-07',
      verified: false,
    },
  ],
  rules: Object.entries(REQUIREMENTS).map(([slug, value]) => ({
    key: `authority.requirement.${slug}`,
    value: { type: 'parameters', value },
    kind: 'contractual_default',
    source: 'demo-synthetic',
  })),
});

assertValidAuthorityPack(DEMO_AUTHORITY_PACK);

/**
 * A pack of its own, so the pin on a demo requirement does not change with it.
 * DEMO: the days are not the figure of any authority.
 */
const CASTING_WINDOW: CastingWindowEntry = {
  schema: 1,
  title: { en: 'DEMO: Casting window', ar: null },
  days: 7,
  inspectionTypes: ['structural_pour'],
};

export const DEMO_CASTING_PACK: PackManifest = sealPack({
  pack_id: 'demo-authority-casting',
  title: `${DEMO_TITLE_PREFIX}: synthetic casting window, not the rule of any real authority`,
  jurisdiction: DEMO_AUTHORITY_PACK.jurisdiction,
  version: '1.0.0',
  effective_from: '2026-01-01',
  sources: DEMO_AUTHORITY_PACK.sources,
  rules: [
    {
      key: CASTING_WINDOW_KEY,
      value: { type: 'parameters', value: CASTING_WINDOW },
      kind: 'contractual_default',
      source: 'demo-synthetic',
    },
  ],
});

assertValidAuthorityPack(DEMO_CASTING_PACK);
