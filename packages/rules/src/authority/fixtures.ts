import {
  REQUIREMENT_SCHEMA_VERSION,
  type RequirementEntryV1,
  type RequirementEntryV2,
} from './requirement-entry.js';

/** A valid requirement entry for tests. A test overrides only what it is about. */
export function validEntry(overrides: Partial<RequirementEntryV1> = {}): RequirementEntryV1 {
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

/** A valid version 2 entry for tests. */
export function validEntryV2(overrides: Partial<RequirementEntryV2> = {}): RequirementEntryV2 {
  return {
    ...validEntry(),
    schema: 2,
    title: { en: 'Test item', ar: 'بند اختبار' },
    authorityKey: 'dxb.dm',
    arDraft: true,
    mark: 'unverified',
    basis: { references: ['DXB-DM-001'], instrument: 'Test instrument', article: null },
    silence: null,
    deadlines: [],
    renewal: null,
    obtainedByStated: false,
    openQuestions: [],
    ...overrides,
  };
}
