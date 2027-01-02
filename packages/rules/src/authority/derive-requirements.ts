import {
  deriveApplicability,
  type Applicability,
  type ProjectAttributes,
} from './applicability.js';
import {
  type OBTAINER_PARTY_TYPES,
  type Predicate,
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
export interface RuleSourceRef {
  readonly title: string;
  readonly url: string;
  /** A person checked the source. Anything else is shown as not verified, never as a fact. */
  readonly verified: boolean;
}

export interface RuleRequirement {
  /** The slug of `authority.requirement.<slug>`. It is the row's `requirement_key`. */
  readonly slug: string;
  readonly entry: RequirementEntry;
  readonly pin: PackPin;
  /** The source the rule cites, copied to the row with the title. */
  readonly source: RuleSourceRef;
}

/** The part of an existing row the plan needs. */
export interface ExistingRequirement {
  readonly requirementKey: string;
  readonly origin: 'rule_pack' | 'tenant';
  readonly decision: 'open' | 'waived' | 'withdrawn';
  /** Any document, permit link, inspection or soil record is attached. */
  readonly hasEvidence: boolean;
  readonly ruleWithdrawnOn: string | null;
  /** Copied from the entry when the row was written, like its pin, and never changed after. */
  readonly ruleStatus: RequirementEntry['status'];
  readonly appliesWhen: readonly Predicate[];
  readonly applicability: Applicability;
  /** Set when a person answered: the generator never overwrites that answer. */
  readonly applicabilityBy: string | null;
  readonly obtainedByPartyType: ObtainerPartyType;
  readonly obtainedByOrgId: string | null;
  /** Set when a person assigned the obtainer: the generator never overwrites that choice. */
  readonly obtainedByReason: string | null;
  /** The copy of the rule's source and list, which follow the rule in force. */
  readonly source: RuleSourceRef | null;
  readonly obtainedByAllowed: readonly ObtainerPartyType[];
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
  readonly appliesWhen: readonly Predicate[];
  readonly applicability: Applicability;
  readonly obtainedByPartyType: ObtainerPartyType;
  /** Who else the rule lets obtain it: a person reassigns only within these. */
  readonly obtainedByAllowed: readonly ObtainerPartyType[];
  /** The one organisation of the default party type, or `null` when none or several (the host picks). */
  readonly obtainedByOrgId: string | null;
  readonly pin: PackPin;
  readonly source: RuleSourceRef;
}

export type RequirementChange =
  | { readonly kind: 'insert'; readonly row: NewRequirement }
  /** The entry left the pack and nothing is attached, so the row is withdrawn. */
  | { readonly kind: 'withdraw'; readonly requirementKey: string }
  /** The entry left the pack but evidence exists: the row stays and is flagged with the day it left. */
  | { readonly kind: 'flag_withdrawn'; readonly requirementKey: string; readonly on: string }
  /** The entry is back in the pack: a generator withdrawal or flag is cleared. */
  | { readonly kind: 'reinstate'; readonly requirementKey: string }
  /**
   * The rule now cites another source, or lets other companies obtain the item. No person decides
   * these, so the copy follows on every row: a source that is no longer verified must not show so.
   */
  | {
      readonly kind: 'recopy';
      readonly requirementKey: string;
      readonly source: RuleSourceRef;
      readonly obtainedByAllowed: readonly ObtainerPartyType[];
    }
  /** The attributes or participants changed. Only the columns that differ are present. */
  | {
      readonly kind: 'update';
      readonly requirementKey: string;
      readonly applicability?: Applicability;
      readonly obtainedByOrgId?: string | null;
    };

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
    appliesWhen: entry.appliesWhen,
    applicability: deriveApplicability(entry, input.attributes),
    obtainedByPartyType: entry.obtainedBy.default,
    obtainedByAllowed: entry.obtainedBy.allowed,
    obtainedByOrgId: resolveObtainer(entry.obtainedBy.default, input.organisationsByPartyType),
    pin: rule.pin,
    source: rule.source,
  };
}

/**
 * What a rerun changes on a row that exists (design §2.4): the applicability unless a person
 * answered it, judged by the status and predicates stored on the row (a newer pack never moves a
 * row that cites an older one), and the obtaining organisation unless a person assigned it. A waiver is a person's
 * decision about the whole row, so a waived row is left alone.
 */
function recompute(
  current: ExistingRequirement,
  input: DeriveInput,
  /** The entry of the same key in force, if any: a row does not store whether it asks a question. */
  entry?: RequirementEntry,
): RequirementChange | null {
  if (current.decision === 'waived') return null;
  const applicability =
    current.applicabilityBy === null
      ? deriveApplicability(
          {
            status: current.ruleStatus,
            appliesWhen: current.appliesWhen,
            ...(entry === undefined ? {} : { schema: entry.schema, question: entry.question }),
          },
          input.attributes,
        )
      : current.applicability;
  // The row's own party type: it was copied when the row was written and never moves.
  const obtainedByOrgId =
    current.obtainedByReason === null
      ? resolveObtainer(current.obtainedByPartyType, input.organisationsByPartyType)
      : current.obtainedByOrgId;
  const changed = {
    ...(applicability === current.applicability ? {} : { applicability }),
    ...(obtainedByOrgId === current.obtainedByOrgId ? {} : { obtainedByOrgId }),
  };
  return Object.keys(changed).length === 0
    ? null
    : { kind: 'update', requirementKey: current.requirementKey, ...changed };
}

function recopy(current: ExistingRequirement, rule: RuleRequirement): RequirementChange | null {
  const { source } = rule;
  const allowed = rule.entry.obtainedBy.allowed;
  const held = current.source;
  const same =
    held !== null &&
    held.title === source.title &&
    held.url === source.url &&
    held.verified === source.verified &&
    [...current.obtainedByAllowed].sort().join() === [...allowed].sort().join();
  return same
    ? null
    : { kind: 'recopy', requirementKey: rule.slug, source, obtainedByAllowed: allowed };
}

const compareRules = (a: RuleRequirement, b: RuleRequirement): number =>
  STAGE_ORDER[a.entry.stage] - STAGE_ORDER[b.entry.stage] || a.slug.localeCompare(b.slug);

/**
 * The plan to bring a project's rule-pack rows in line with the entries in force, the project's
 * attributes and its participants. A row that exists keeps its place, its evidence and what a person
 * answered. Changes come in a fixed order (the entries in force by stage then slug, then the entries
 * that left by key), so two runs agree byte for byte.
 *
 * With no rules in force at all (another jurisdiction, or a registry with no pack) nothing is known
 * about which entries left, so nothing is withdrawn or flagged.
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
    } else if (current.origin === 'rule_pack') {
      if (current.decision === 'withdrawn' || current.ruleWithdrawnOn !== null) {
        changes.push({ kind: 'reinstate', requirementKey: rule.slug });
      }
      const copied = recopy(current, rule);
      if (copied !== null) changes.push(copied);
      const update = recompute(current, input, rule.entry);
      if (update !== null) changes.push(update);
    }
  }
  if (input.rules.length === 0) return changes;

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
