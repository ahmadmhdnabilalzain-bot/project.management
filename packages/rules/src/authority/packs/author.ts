import { sealPack } from '../../content-hash.js';
import type { Jurisdiction } from '../../jurisdiction.js';
import type { PackManifest } from '../../manifest.js';
import type { ClockEntry, RecurringCertificateEntry } from '../clock-entry.js';
import {
  REQUIREMENT_SCHEMA_VERSION_2,
  type Deadline,
  type Predicate,
  type RequirementEntryV2,
} from '../requirement-entry.js';
import { REFERENCE_LINKS } from './reference-links.js';

/**
 * Authoring shorthand for the candidate packs. A fact is taken from the owner's reference in
 * `docs/product/source/regulations/` and names its entry there. Nothing here is verified: a pack
 * becomes usable in production only after a professional review (ADR-0006).
 */

const PARTIES = {
  dev: 'developer',
  pmc: 'pmc',
  lc: 'lead_consultant',
  sc: 'supervision_consultant',
  ds: 'design_subconsultant',
  mc: 'main_contractor',
  ec: 'enabling_contractor',
  dsc: 'domestic_subcontractor',
} as const;
export type Party = keyof typeof PARTIES;

const GATES = {
  PA: 'permit_application',
  SS: 'site_start',
  CR: 'completion_request',
  HO: 'handover',
} as const;
export type Gate = keyof typeof GATES | null;

export interface Basis {
  /** Ids in the reference, separated by spaces. The first gives the link. */
  readonly ref: string;
  readonly law: string;
  readonly art?: string;
  /** The reference marks it as secondary. */
  readonly s?: true;
}

export interface RequirementDraft extends Basis {
  readonly en: string;
  readonly ar: string;
  readonly auth: string;
  readonly stage: RequirementEntryV2['stage'];
  readonly gate: Gate;
  readonly by: Party;
  /** The source says who obtains it. */
  readonly stated?: true;
  readonly also?: readonly Party[];
  readonly kind?: RequirementEntryV2['kind'];
  readonly soil?: true;
  readonly when?: readonly Predicate[];
  /** Makes the entry conditional: the yes or no question put to the host. */
  readonly q?: string;
  readonly info?: true;
  readonly months?: number;
  readonly dep?: readonly string[];
  readonly silence?: 'approval' | 'refusal';
  readonly time?: readonly Deadline[];
  readonly renew?: { readonly max?: number; readonly daysBefore?: number };
  readonly open?: readonly string[];
  readonly note?: string;
}

/** `days` is for a source that does not say which days it counts. */
type Unit = Deadline['unit'] | 'days';

const counted = (unit: Unit): Pick<Deadline, 'unit' | 'dayTypeStated'> =>
  unit === 'days' ? { unit: 'calendar_days', dayTypeStated: false } : { unit };

/** The time the authority takes to answer, from the submission. */
export const answers = (amount: number, unit: Unit): Deadline => ({
  amount,
  ...counted(unit),
  direction: 'after',
  from: 'application_submitted',
  by: 'authority',
});

/** A time the project must keep. */
export const within = (
  amount: number,
  unit: Unit,
  direction: Deadline['direction'],
  from: Deadline['from'],
): Deadline => ({ amount, ...counted(unit), direction, from, by: 'applicant' });

export const area = (code: string): Predicate => ({ attr: 'authorityArea', eq: code });
export const use = (...uses: string[]): Predicate => ({ attr: 'buildingUse', in: uses });
export const atLeast = (
  attr: 'floorAreaM2' | 'peakHourTrips' | 'storeysAboveGround' | 'heightMetres',
  value: number,
): Predicate => ({ attr, gte: value });

function kindOf(slug: string): RequirementEntryV2['kind'] {
  if (slug.endsWith('_noc')) return 'noc';
  if (slug.endsWith('_permit')) return 'permit';
  if (slug.endsWith('_certificate')) return 'certificate';
  if (slug.endsWith('_inspection')) return 'inspection';
  if (slug.endsWith('_registration') || slug.endsWith('_record')) return 'record';
  return 'approval';
}

const referencesOf = (basis: Basis): string[] => basis.ref.split(' ');

const basisOf = (basis: Basis): RequirementEntryV2['basis'] => ({
  references: referencesOf(basis),
  instrument: basis.law,
  article: basis.art ?? null,
});

const markOf = (basis: Basis): RequirementEntryV2['mark'] =>
  basis.s === true ? 'unverified' : 'official_source_named';

function requirement(slug: string, draft: RequirementDraft): RequirementEntryV2 {
  const kind = draft.kind ?? kindOf(slug);
  let evidenceKind: RequirementEntryV2['evidenceKind'] = 'document';
  if (draft.soil === true) evidenceKind = 'soil_investigation';
  else if (kind === 'permit') evidenceKind = 'permit';
  else if (kind === 'inspection') evidenceKind = 'inspection';
  const gate = draft.gate === null || draft.info === true ? null : GATES[draft.gate];
  let status: RequirementEntryV2['status'] = 'required';
  if (draft.q !== undefined) status = 'conditional';
  if (draft.info === true) status = 'informational';
  const by = PARTIES[draft.by];
  const submitGuard =
    evidenceKind === 'permit' && (gate === 'permit_application' || gate === 'completion_request')
      ? gate
      : null;
  return {
    schema: REQUIREMENT_SCHEMA_VERSION_2,
    title: { en: draft.en, ar: draft.ar },
    arDraft: true,
    kind,
    evidenceKind,
    authorityKey: draft.auth,
    serviceKey: null,
    stage: draft.stage,
    gate,
    status,
    appliesWhen: [...(draft.when ?? [])],
    obtainedBy: {
      default: by,
      allowed: [by, ...(draft.also ?? []).map((party) => PARTIES[party])],
    },
    obtainedByStated: draft.stated === true,
    referenceRequired: kind !== 'inspection' && kind !== 'record',
    validityMonths: draft.months ?? null,
    needsAcceptance: false,
    dependsOn: [...(draft.dep ?? [])],
    submitGuard,
    question: draft.q ?? null,
    note: draft.note ?? null,
    mark: markOf(draft),
    basis: basisOf(draft),
    silence: draft.silence ?? null,
    deadlines: [...(draft.time ?? [])],
    renewal:
      draft.renew === undefined
        ? null
        : {
            maxTimes: draft.renew.max ?? null,
            applyDaysBeforeExpiry: draft.renew.daysBefore ?? null,
          },
    openQuestions: [...(draft.open ?? [])],
  };
}

export interface ClockDraft extends Basis {
  readonly en: string;
  readonly ar: string;
  readonly event: ClockEntry['event'];
  readonly immediately?: true;
  readonly time?: readonly Deadline[];
  readonly to: readonly string[];
  readonly area?: ClockEntry['authorityArea'];
  readonly open?: readonly string[];
}

export interface RecurringDraft extends Basis {
  readonly en: string;
  readonly ar: string;
  readonly every: RecurringCertificateEntry['every'];
  readonly area?: RecurringCertificateEntry['authorityArea'];
  readonly open?: readonly string[];
}

const extraShape = (draft: ClockDraft | RecurringDraft) => ({
  schema: 2 as const,
  title: { en: draft.en, ar: draft.ar },
  arDraft: true,
  mark: markOf(draft),
  basis: basisOf(draft),
  authorityArea: draft.area ?? null,
  openQuestions: [...(draft.open ?? [])],
});

export interface PackDraftData {
  readonly id: string;
  readonly name: string;
  readonly jurisdiction: Jurisdiction;
  readonly requirements: Readonly<Record<string, RequirementDraft>>;
  readonly clocks?: Readonly<Record<string, ClockDraft>>;
  readonly recurring?: Readonly<Record<string, RecurringDraft>>;
}

const REPOSITORY_REFERENCE =
  'https://github.com/ahmadmhdnabilalzain-bot/project.management/tree/main/docs/product/source/regulations';

export function candidatePack(data: PackDraftData): PackManifest {
  const sources = new Map<string, Record<string, unknown>>();
  const sourceOf = (basis: Basis): string => {
    const [first = ''] = referencesOf(basis);
    const id = first.toLowerCase();
    if (!sources.has(id)) {
      sources.set(id, {
        id,
        title: basis.law,
        issuer: `Reference entry ${first}`,
        // No link of its own: the reference entry is where to look.
        url: REFERENCE_LINKS[first]?.url ?? REPOSITORY_REFERENCE,
        retrieved_on: '2026-12-23',
        verified: false,
      });
    }
    return id;
  };
  const rule = (key: string, basis: Basis, value: unknown): Record<string, unknown> => ({
    key,
    value: { type: 'parameters', value },
    kind: 'statutory',
    source: sourceOf(basis),
  });
  const rules = [
    ...Object.entries(data.requirements).map(([slug, draft]) =>
      rule(`authority.requirement.${slug}`, draft, requirement(slug, draft)),
    ),
    ...Object.entries(data.clocks ?? {}).map(([slug, draft]) =>
      rule(`authority.clock.${slug}`, draft, {
        ...extraShape(draft),
        event: draft.event,
        immediately: draft.immediately === true,
        deadlines: [...(draft.time ?? [])],
        to: [...draft.to],
      }),
    ),
    ...Object.entries(data.recurring ?? {}).map(([slug, draft]) =>
      rule(`authority.recurring_certificate.${slug}`, draft, {
        ...extraShape(draft),
        every: draft.every,
      }),
    ),
  ];
  return sealPack({
    pack_id: data.id,
    title: `CANDIDATE, not verified: ${data.name}`,
    jurisdiction: data.jurisdiction,
    version: '0.1.0',
    effective_from: '2026-01-01',
    sources: [...sources.values()],
    rules,
  });
}
