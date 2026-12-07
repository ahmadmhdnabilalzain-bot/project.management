import { intervalsOverlap, describeInterval, type DateInterval } from './dates.js';
import { computeContentHash } from './content-hash.js';
import {
  ContentHashMismatchError,
  DuplicatePackError,
  OverlappingPacksError,
  PackValidationError,
  PrecedenceConflictError,
} from './errors.js';
import { isMoreSpecificWithin, jurisdictionId } from './jurisdiction.js';
import { packManifestSchema, ruleInterval, type PackManifest, type RuleEntry } from './manifest.js';

export type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

/** One rule entry together with the pack it came from and the days it is effective. */
export interface IndexedRule {
  readonly pack: DeepReadonly<PackManifest>;
  readonly rule: DeepReadonly<RuleEntry>;
  readonly interval: DateInterval;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const member of Object.values(value)) deepFreeze(member);
  }
  return value;
}

/** A private copy, so later edits by the caller cannot reach a loaded pack. Non-cloneable input is a pack error. */
function cloneRaw(raw: unknown, index: number): unknown {
  try {
    return structuredClone(raw);
  } catch (error) {
    throw new PackValidationError(
      `Pack at position ${String(index)} cannot be read as plain data.`,
      {
        cause: error,
        details: { position: index },
      },
    );
  }
}

function parsePack(raw: unknown, index: number): PackManifest {
  const parsed = packManifestSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  throw new PackValidationError(
    `Pack at position ${String(index)} does not match the manifest schema.`,
    {
      cause: parsed.error,
      details: {
        position: index,
        issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      },
    },
  );
}

function verifyHash(pack: PackManifest): void {
  const actual = computeContentHash(pack);
  if (actual !== pack.content_hash) {
    throw new ContentHashMismatchError(
      `Pack ${pack.pack_id}@${pack.version} does not match its content_hash: it was edited after release.`,
      { pack_id: pack.pack_id, version: pack.version, declared: pack.content_hash, actual },
    );
  }
}

function describeEntry({ pack, rule, interval }: IndexedRule): Record<string, unknown> {
  return {
    pack_id: pack.pack_id,
    version: pack.version,
    jurisdiction: jurisdictionId(pack.jurisdiction),
    key: rule.key,
    interval: describeInterval(interval),
  };
}

function assertNoOverlaps(entries: readonly IndexedRule[]): void {
  entries.forEach((first, index) => {
    for (const second of entries.slice(index + 1)) {
      const sameSlot =
        first.rule.key === second.rule.key &&
        jurisdictionId(first.pack.jurisdiction) === jurisdictionId(second.pack.jurisdiction);
      if (sameSlot && intervalsOverlap(first.interval, second.interval)) {
        throw new OverlappingPacksError(
          `Rule "${first.rule.key}" is defined by two packs for the same jurisdiction on overlapping dates. ` +
            'End the earlier pack with effective_to (the first day it no longer applies).',
          { first: describeEntry(first), second: describeEntry(second) },
        );
      }
    }
  });
}

function assertBindingRulesRespected(entries: readonly IndexedRule[]): void {
  for (const binding of entries.filter((entry) => entry.rule.precedence === 'binding')) {
    const offender = entries.find(
      (other) =>
        other.rule.key === binding.rule.key &&
        isMoreSpecificWithin(other.pack.jurisdiction, binding.pack.jurisdiction) &&
        intervalsOverlap(other.interval, binding.interval),
    );
    if (offender) {
      throw new PrecedenceConflictError(
        `Rule "${binding.rule.key}" is binding at ${jurisdictionId(binding.pack.jurisdiction)} ` +
          `but ${jurisdictionId(offender.pack.jurisdiction)} defines it too.`,
        { binding: describeEntry(binding), override: describeEntry(offender) },
      );
    }
  }
}

/**
 * Validates and loads a set of packs. Fails fast, with a typed error, on the first problem:
 * schema (RULE_PACK_INVALID), edited content (RULE_PACK_HASH_MISMATCH), the same pack twice
 * (RULE_PACK_DUPLICATE), overlapping packs (RULE_PACKS_OVERLAP) and a forbidden override
 * (RULE_PRECEDENCE_CONFLICT). The returned packs are private deep-frozen copies.
 */
export function loadPackSet(rawPacks: readonly unknown[]): readonly DeepReadonly<PackManifest>[] {
  const packs: DeepReadonly<PackManifest>[] = [];
  const seen = new Set<string>();
  rawPacks.forEach((raw, index) => {
    const pack = parsePack(cloneRaw(raw, index), index);
    verifyHash(pack);
    const identity = `${pack.pack_id}@${pack.version}`;
    if (seen.has(identity)) {
      throw new DuplicatePackError(`Pack ${identity} is loaded twice.`, {
        pack_id: pack.pack_id,
        version: pack.version,
      });
    }
    seen.add(identity);
    packs.push(deepFreeze(pack));
  });
  const entries = indexRules(packs);
  assertNoOverlaps(entries);
  assertBindingRulesRespected(entries);
  return packs;
}

export function indexRules(packs: readonly DeepReadonly<PackManifest>[]): readonly IndexedRule[] {
  return packs.flatMap((pack) =>
    pack.rules.map((rule) => ({ pack, rule, interval: ruleInterval(pack, rule) })),
  );
}
