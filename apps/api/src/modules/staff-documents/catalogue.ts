import { PARTY_TYPES } from '@pm/contracts';
import { z } from 'zod';
import requirementsFile from './seed/document-requirements.v1.json' with { type: 'json' };
import typesFile from './seed/document-types.v1.json' with { type: 'json' };
import rolesFile from './seed/staff-roles.v1.json' with { type: 'json' };
import {
  ALERT_AUDIENCES,
  DOCUMENT_DOMAINS,
  EMIRATE_PROFILES,
  EXPIRY_SOURCES,
  LEGAL_BASES,
  REGIMES,
  SENSITIVITIES,
  SEVERITIES,
  STAFF_TIERS,
  STATUS_CATEGORIES,
  SUBJECT_KINDS,
} from './vocabulary.js';

/**
 * The seed catalogue (design `docs/design/staff-and-company-documents.md` section 2.3, research
 * `docs/product/research/uae-staff-and-company-documents.md` sections 2 and 3). The rows are data
 * in `seed/*.v1.json`; this file validates them, so a bad edit fails when the module loads and
 * not while a tenant is being set up.
 */
const code = z.string().min(1).max(64);
const name = z.string().trim().min(1).max(200);
const sourceRef = z.url({ protocol: /^https$/ }).nullable();

const documentType = z.strictObject({
  code,
  nameEn: name,
  nameAr: name,
  subjectKind: z.enum(SUBJECT_KINDS),
  domain: z.enum(DOCUMENT_DOMAINS),
  statusCategory: z.enum(STATUS_CATEGORIES),
  sensitivity: z.enum(SENSITIVITIES),
  health: z.boolean(),
  hasNumber: z.boolean(),
  numberRequired: z.boolean(),
  hasExpiry: z.boolean(),
  expirySource: z.enum(EXPIRY_SOURCES),
  externalOwner: code.nullable(),
  defaultAlertOffsetsDays: z.array(z.int().min(1).max(365)).max(8),
  alertAudience: z.array(z.enum(ALERT_AUDIENCES)).min(1),
  emirateProfile: z.enum(EMIRATE_PROFILES),
  legalBasis: z.enum(LEGAL_BASES),
  sourceRef,
});

const staffRole = z.strictObject({
  code,
  nameEn: name,
  nameAr: name,
  departmentCode: code,
  tier: z.enum(STAFF_TIERS),
  partyTypes: z.array(z.enum(PARTY_TYPES)).min(1),
  /** The research section 3 position this role covers; null for a role it does not list. */
  position: code.nullable(),
  sortOrder: z.int().positive(),
});

const requirement = z.strictObject({
  /** A staff role code; null is the baseline that applies to every person. */
  role: code.nullable(),
  type: code,
  severity: z.enum(SEVERITIES),
  basis: z.enum(LEGAL_BASES),
  emirateProfile: z.enum(EMIRATE_PROFILES),
  appliesToRegime: z.enum(REGIMES),
  sourceRef,
  note: z.string().min(1).max(500).nullable(),
});

const file = <T extends z.ZodType>(row: T) =>
  z.strictObject({ catalogueVersion: z.int().positive(), rows: z.array(row) });

export type SeedDocumentType = z.infer<typeof documentType>;
export type SeedStaffRole = z.infer<typeof staffRole>;
export type SeedRequirement = z.infer<typeof requirement>;

export interface SeedCatalogue {
  readonly catalogueVersion: number;
  readonly documentTypes: readonly SeedDocumentType[];
  readonly staffRoles: readonly SeedStaffRole[];
  readonly requirements: readonly SeedRequirement[];
}

/**
 * The stable identity of a seeded requirement row. It is stored on the row and never changes, so
 * seeding again finds a row the tenant has since deactivated or re-scoped and leaves it alone.
 */
export const requirementSeedKey = (row: SeedRequirement): string =>
  [row.role ?? 'baseline', row.type, row.emirateProfile, row.appliesToRegime].join('/');

function assertUnique(kind: string, keys: readonly string[]): void {
  const repeated = keys.filter((key, index) => keys.indexOf(key) !== index);
  if (repeated.length > 0) {
    throw new Error(`Seed catalogue: duplicate ${kind} ${[...new Set(repeated)].join(', ')}`);
  }
}

type EmirateProfile = (typeof EMIRATE_PROFILES)[number];

const FEDERAL: readonly EmirateProfile[] = EMIRATE_PROFILES;

/**
 * The emirates each cited page speaks for. A `law` claim may only be made where its source
 * reaches: it cannot be relaxed once seeded. Add a source here when a row first cites it.
 */
const SOURCE_COVERAGE: Readonly<Record<string, readonly EmirateProfile[]>> = {
  'https://u.ae/en/information-and-services/visa-and-emirates-id/emirates-id': FEDERAL,
  'https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/work-permits':
    FEDERAL,
  'https://u.ae/en/information-and-services/health-and-fitness/Healthcare-access-and-insurance/getting-a-health-insurance':
    FEDERAL,
  'https://www.dubai.ae/living/healthcare/medical-fitness-for-residence-visa': FEDERAL,
  'https://www.dubai.ae/living/jobs-employment/involuntary-loss-of-employment': FEDERAL,
  'https://dmpmedia.dm.gov.ae/uploads/2025/12/DM-HSD-S3_Certification-Scheme-for-OHS-Practitioner_V1.pdf':
    ['dubai'],
  // A Dubai Development Authority circular: narrower than the emirate, see the rows' notes.
  'https://dda.gov.ae/-/media/5C148AD33E5949DC98B5BC5829B073DD.pdf': ['dubai'],
  'https://dlp.dubai.gov.ae/Legislation%20Reference/2022/Executive%20Council%20Resolution%20No.%20(28)%20of%202022%20Concerning%20the%20Insurance%20Policy%20Required.html':
    ['dubai'],
};

function assertLawIsSourced(
  row: { readonly sourceRef: string | null; readonly emirateProfile: EmirateProfile },
  label: string,
): void {
  if (row.sourceRef === null) {
    throw new Error(`Seed catalogue: ${label} states a law and cites no source`);
  }
  if (!(SOURCE_COVERAGE[row.sourceRef] ?? []).includes(row.emirateProfile)) {
    throw new Error(`Seed catalogue: ${label} states a law where its source does not reach`);
  }
}

/** Checks the rows against each other; the zod schemas check each row on its own. */
export function assertConsistent(catalogue: SeedCatalogue): void {
  const { documentTypes, staffRoles, requirements } = catalogue;
  assertUnique(
    'document type',
    documentTypes.map((type) => type.code),
  );
  assertUnique(
    'staff role',
    staffRoles.map((role) => role.code),
  );
  assertUnique('requirement', requirements.map(requirementSeedKey));
  const types = new Set(documentTypes.map((type) => type.code));
  const roles = new Set(staffRoles.map((role) => role.code));
  for (const row of requirements) {
    if (!types.has(row.type)) {
      throw new Error(`Seed catalogue: requirement names unknown document type ${row.type}`);
    }
    if (row.role !== null && !roles.has(row.role)) {
      throw new Error(`Seed catalogue: requirement names unknown staff role ${row.role}`);
    }
  }
  for (const row of requirements.filter((each) => each.basis === 'law')) {
    assertLawIsSourced(row, `requirement ${requirementSeedKey(row)}`);
  }
  for (const type of documentTypes.filter((each) => each.legalBasis === 'law')) {
    assertLawIsSourced(type, `document type ${type.code}`);
  }
}

function loadSeedCatalogue(): SeedCatalogue {
  const types = file(documentType).parse(typesFile);
  const roles = file(staffRole).parse(rolesFile);
  const requirements = file(requirement).parse(requirementsFile);
  const versions = new Set([types, roles, requirements].map((part) => part.catalogueVersion));
  if (versions.size !== 1) {
    throw new Error('Seed catalogue: the three files carry different catalogue versions');
  }
  const catalogue: SeedCatalogue = {
    catalogueVersion: types.catalogueVersion,
    documentTypes: types.rows,
    staffRoles: roles.rows,
    requirements: requirements.rows,
  };
  assertConsistent(catalogue);
  return catalogue;
}

export const SEED_CATALOGUE: SeedCatalogue = loadSeedCatalogue();
