import { REQUIREMENT_SCHEMA_VERSION, type RequirementEntry } from './requirement-entry.js';

/** A valid requirement entry for tests. A test overrides only what it is about. */
export function validEntry(overrides: Partial<RequirementEntry> = {}): RequirementEntry {
  return {
    schema: REQUIREMENT_SCHEMA_VERSION,
    title: { en: 'DEMO: Test item', ar: null },
    kind: 'approval',
    evidenceKind: 'document',
    authorityKey: 'demo.municipality',
    serviceKey: null,
    stage: 'DS',
    gate: 'permit_application',
    status: 'required',
    appliesWhen: [],
    obtainedBy: { default: 'lead_consultant', allowed: ['lead_consultant'] },
    referenceRequired: true,
    validityMonths: null,
    needsAcceptance: false,
    dependsOn: [],
    submitGuard: null,
    question: null,
    note: null,
    ...overrides,
  };
}
