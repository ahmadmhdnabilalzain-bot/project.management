/**
 * The demo files as this area reads them. Their shape is held by `seed.schema.json` and
 * `scripts/check_demo_seed.py`, which CI runs, so it is named here and not checked a second time.
 */
import type {
  Checklist,
  ContractParties,
  EmergencyContact,
  ExternalContact,
  Incident,
  InspectionDetail,
  Named,
  Ncr,
  NcrCost,
  NcrStory,
  Observation,
  Permit,
  Pour,
  Room,
  SafetyRecords,
  SeedInspection,
  Snag,
  ToolboxTalk,
} from './types';

export interface Quality {
  readonly ncrs: readonly Ncr[];
  readonly ncr_costs: readonly NcrCost[];
  readonly register: {
    readonly checklists: readonly Checklist[];
    readonly inspections: readonly (SeedInspection &
      InspectionDetail & { readonly kind: 'work' | 'material' })[];
    readonly existing: readonly (InspectionDetail & { readonly inspection: string })[];
    readonly ncr_details: readonly NcrStory[];
    readonly rooms: readonly Room[];
    readonly pours: readonly Pour[];
    readonly snags: readonly Snag[];
  };
}

export interface Safety {
  readonly records: SafetyRecords;
  readonly hazards: readonly Named[];
  readonly controls: readonly Named[];
  readonly permits: readonly Permit[];
  readonly toolbox_talks: readonly ToolboxTalk[];
  readonly observations: readonly Observation[];
  readonly incidents: readonly Incident[];
}

export interface Emergency {
  readonly plan: { readonly site_gate_note: string; readonly site_gate_note_ar: string };
  readonly public_numbers: readonly { readonly code: string; readonly phone: string }[];
  readonly external_contacts: readonly ExternalContact[];
  readonly entries: readonly EmergencyContact[];
}

export interface Names {
  readonly companies: readonly { readonly id: string; readonly name: string }[];
  readonly personas: readonly { readonly id: string; readonly name: string }[];
}

export function parseQuality(value: unknown): Quality {
  const file = value as {
    provisional_quality: Pick<Quality, 'ncrs' | 'ncr_costs'>;
    provisional_quality_register: Quality['register'];
  };
  return { ...file.provisional_quality, register: file.provisional_quality_register };
}

export const parseOperations = (value: unknown): readonly SeedInspection[] =>
  (value as { inspections: readonly SeedInspection[] }).inspections;

export const parseSafety = (value: unknown): Safety =>
  (value as { provisional_safety: Safety }).provisional_safety;

export const parseEmergency = (value: unknown): Emergency =>
  (value as { provisional_emergency: Emergency }).provisional_emergency;

export const parseNames = (value: unknown): Names => value as Names;

export const parseContracts = (value: unknown): readonly ContractParties[] =>
  (value as { contracts: readonly ContractParties[] }).contracts.map(({ id, parties }) => ({
    id,
    parties,
  }));

export const parseProject = (value: unknown) =>
  value as { work_packages: readonly { readonly id: string; readonly name: string }[] };

export const parseDocuments = (value: unknown) =>
  value as {
    documents: readonly { readonly id: string; readonly number: string; readonly title: string }[];
    submittals: readonly { readonly id: string; readonly number: string; readonly title: string }[];
  };
