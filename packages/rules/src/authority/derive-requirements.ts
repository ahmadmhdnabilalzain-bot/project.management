import {
  deriveApplicability,
  type Applicability,
  type ProjectAttributes,
} from './applicability.js';
import {
  type OBTAINER_PARTY_TYPES,
  type REQUIREMENT_STAGES,
  type RequirementEntry,
} from './requirement-entry.js';

/**
 * The pure part of the generator (authority design §2.4, "The generator"). It compares the rule
 * entries in force with the rows a project already has and returns the plan to apply. It reads no
 * database and no clock, so the same input always gives the same plan: the generator is
 * deterministic, additive and idempotent. It never deletes.
 */

export type ObtainerPartyType = (typeof OBTAINER_PARTY_TYPES)[number];
export type RequirementStage = (typeof REQUIREMENT_STAGES)[number];

/** The pack a row was computed from (ADR-0006 pin), stored on the row so a rule change never moves it. */
export interface PackPin {
  readonly packId: string;
  readonly packVersion: string;
  readonly packContentHash: string;
}

/** One entry of the rule pack in force for the project's jurisdiction, parsed and validated. */
export interface RuleRequirement {
  /** The slug of `authority.requirement.<slug>`. It is the row's `requirement_key`. */
  readonly slug: string;
  readonly entry: RequirementEntry;
  readonly pin: PackPin;
}

/** The part of an existing row the plan needs. */
export interface ExistingRequirement {
  readonly requirementKey: string;
  readonly origin: 'rule_pack' | 'tenant';
  readonly decision: 'open' | 'waived' | 'withdrawn';
  /** Any document, permit link, inspection or soil record is attached. */
  readonly hasEvidence: boolean;
  readonly ruleWithdrawnOn: string | null;
}

export interface NewRequirement {
  readonly requirementKey: string;
  readonly origin: 'rule_pack';
  readonly titleEn: string;
  readonly titleAr: string | null;
  readonly authorityKey: string;
  readonly serviceKey: string | null;
  readonly kind: RequirementEntry['kind'];
  readonly evidenceKind: RequirementEntry['evidenceKind'];
  readonly stage: RequirementStage;
  readonly gateKey: RequirementEntry['gate'];
  readonly ruleStatus: RequirementEntry['status'];
  readonly referenceRequired: boolean;
  readonly needsAcceptance: boolean;
  readonly validityMonths: number | null;
  readonly dependsOnKeys: readonly string[];
  readonly applicability: Applicability;
  readonly obtainedByPartyType: ObtainerPartyType;
  /** The one organisation of the default party type, or `null` when none or several (the host picks). */
  readonly obtainedByOrgId: string | null;
  readonly pin: PackPin;
}

export type RequirementChange =
  | { readonly kind: 'insert'; readonly row: NewRequirement }
  /** The entry left the pack and nothing is attached, so the row is withdrawn. */
  | { readonly kind: 'withdraw'; readonly requirementKey: string }
  /** The entry left the pack but evidence exists: the row stays and is flagged with the day it left. */
  | { readonly kind: 'flag_withdrawn'; readonly requirementKey: string; readonly on: string }
  /** The entry is back in the pack: a generator withdrawal or flag is cleared. */
  | { readonly kind: 'reinstate'; readonly requirementKey: string };

export interface DeriveInput {
  readonly rules: readonly RuleRequirement[];
  readonly attributes: ProjectAttributes;
  /** The organisations of the project by party type, from `ParticipantDirectory.orgsByPartyType`. */
  readonly organisationsByPartyType: Readonly<
    Partial<Record<ObtainerPartyType, readonly string[]>>
  >;
  readonly existing: readonly ExistingRequirement[];
  /** Today in Asia/Dubai as `YYYY-MM-DD`. Injected so the plan is deterministic. */
  readonly today: string;
}

const STAGE_ORDER: Readonly<Record<RequirementStage, number>> = {
  PD: 0,
  DS: 1,
  BC: 2,
  CN: 3,
  TC: 4,
  CP: 5,
};

function resolveObtainer(
  partyType: ObtainerPartyType,
  organisationsByPartyType: DeriveInput['organisationsByPartyType'],
): string | null {
  const organisations = organisationsByPartyType[partyType] ?? [];
  // Exactly one: that organisation. None: unassigned. Several: the host picks, never a guess (design §2.4).
  return organisations.length === 1 ? (organisations[0] ?? null) : null;
}

function toRow(rule: RuleRequirement, input: DeriveInput): NewRequirement {
  const { entry } = rule;
  return {
    requirementKey: rule.slug,
    origin: 'rule_pack',
    titleEn: entry.title.en,
    titleAr: entry.title.ar,
    authorityKey: entry.authorityKey,
    serviceKey: entry.serviceKey,
    kind: entry.kind,
    evidenceKind: entry.evidenceKind,
    stage: entry.stage,
    gateKey: entry.gate,
    ruleStatus: entry.status,
    referenceRequired: entry.referenceRequired,
    needsAcceptance: entry.needsAcceptance,
    validityMonths: entry.validityMonths,
    dependsOnKeys: [...entry.dependsOn],
    applicability: deriveApplicability(entry, input.attributes),
    obtainedByPartyType: entry.obtainedBy.default,
    obtainedByOrgId: resolveObtainer(entry.obtainedBy.default, input.organisationsByPartyType),
    pin: rule.pin,
  };
}

const compareRules = (a: RuleRequirement, b: RuleRequirement): number =>
  STAGE_ORDER[a.entry.stage] - STAGE_ORDER[b.entry.stage] || a.slug.localeCompare(b.slug);

/**
 * The plan to bring a project's rule-pack rows in line with the entries in force. A row that
 * exists keeps its place, its evidence and its answers: only a missing row is inserted. Changes come
 * in a fixed order (inserts by stage then slug, then the rest by key), so two runs agree byte for byte.
 */
export function deriveRequirementChanges(input: DeriveInput): readonly RequirementChange[] {
  const slugs = new Set<string>();
  for (const rule of input.rules) {
    if (slugs.has(rule.slug)) throw new Error(`Rule requirement "${rule.slug}" appears twice.`);
    slugs.add(rule.slug);
  }
  const existingByKey = new Map(input.existing.map((row) => [row.requirementKey, row]));
  const changes: RequirementChange[] = [];

  for (const rule of [...input.rules].sort(compareRules)) {
    const current = existingByKey.get(rule.slug);
    if (current === undefined) {
      changes.push({ kind: 'insert', row: toRow(rule, input) });
    } else if (
      current.origin === 'rule_pack' &&
      (current.decision === 'withdrawn' || current.ruleWithdrawnOn !== null)
    ) {
      changes.push({ kind: 'reinstate', requirementKey: rule.slug });
    }
  }

  const stale = input.existing
    .filter((row) => row.origin === 'rule_pack' && !slugs.has(row.requirementKey))
    .sort((a, b) => a.requirementKey.localeCompare(b.requirementKey));
  for (const row of stale) {
    if (row.decision === 'withdrawn' || row.ruleWithdrawnOn !== null) continue;
    changes.push(
      // A waiver is a person's decision, so it is protected like evidence: flagged, never overwritten.
      row.hasEvidence || row.decision === 'waived'
        ? { kind: 'flag_withdrawn', requirementKey: row.requirementKey, on: input.today }
        : { kind: 'withdraw', requirementKey: row.requirementKey },
    );
  }
  return changes;
}
