import { z } from 'zod';
import { intervalContains, isoDateSchema, type IsoDate } from './dates.js';
import {
  InvalidQueryError,
  PinnedPackNotFoundError,
  RuleNotFoundError,
  UnverifiedPackError,
  ValueTypeMismatchError,
  ContentHashMismatchError,
} from './errors.js';
import {
  jurisdictionChain,
  jurisdictionId,
  jurisdictionSchema,
  type Jurisdiction,
} from './jurisdiction.js';
import {
  contentHashSchema,
  isPackVerified,
  packIdSchema,
  packRefOf,
  ruleKeySchema,
  semverSchema,
  type PackManifest,
  type PackRef,
  type RuleSource,
  type RuleValue,
  type RuleValueType,
} from './manifest.js';
import { indexRules, loadPackSet, type DeepReadonly, type IndexedRule } from './pack-set.js';

/**
 * `production`: packs that are not fully verified are refused (RULE_PACK_UNVERIFIED).
 * `non_production`: unverified packs resolve, for development, tests and review of a draft.
 * There is deliberately no default: the caller states which one it is.
 */
export type RegistryContext = 'production' | 'non_production';

export interface RuleQuery {
  readonly jurisdiction: Jurisdiction;
  /** The calendar day the rule must be effective on. */
  readonly at: IsoDate;
  /** Resolve exactly this released pack instead of searching. See {@link RuleRegistry.resolve}. */
  readonly pin?: PackRef;
}

export interface ResolvedRule {
  readonly key: string;
  readonly value: DeepReadonly<RuleValue>;
  readonly kind: 'statutory' | 'contractual_default';
  /** Jurisdiction of the pack the rule came from (may be less specific than the one asked for). */
  readonly jurisdiction: DeepReadonly<Jurisdiction>;
  /** Store this with the computation: pass it back as `pin` to reproduce the result exactly. */
  readonly pack: PackRef;
  readonly source: DeepReadonly<RuleSource>;
  readonly effective_from: IsoDate;
  readonly effective_to: IsoDate | undefined;
  readonly verified: boolean;
}

export type ResolvedRuleOfType<T extends RuleValueType> = ResolvedRule & {
  readonly value: Extract<DeepReadonly<RuleValue>, { type: T }>;
};

function hasValueType<T extends RuleValueType>(
  rule: ResolvedRule,
  type: T,
): rule is ResolvedRuleOfType<T> {
  return rule.value.type === type;
}

/** Identity and status of a loaded pack, without its rules. Safe to show in any context. */
export interface PackSummary {
  readonly pack_id: string;
  readonly version: string;
  readonly content_hash: string;
  readonly jurisdiction: DeepReadonly<Jurisdiction>;
  readonly effective_from: IsoDate;
  readonly effective_to: IsoDate | undefined;
  readonly verified: boolean;
}

export interface RuleVersion {
  readonly pack: PackRef;
  readonly effective_from: IsoDate;
  readonly effective_to: IsoDate | undefined;
  readonly verified: boolean;
}

export interface RuleRegistry {
  /**
   * The rule in force for `key` in `query.jurisdiction` on `query.at`: the most specific
   * jurisdiction that has one (free zone, then emirate, then federal). Throws RULE_NOT_FOUND
   * when none applies; there is never a default or a silent fallback to another date or pack.
   * With `query.pin` the answer comes from that exact pack version, or the call throws.
   */
  resolve(key: string, query: RuleQuery): ResolvedRule;
  /** Like {@link resolve}, but also asserts the value type and narrows it. */
  resolveAs<T extends RuleValueType>(key: string, type: T, query: RuleQuery): ResolvedRuleOfType<T>;
  /** Every rule under `prefix` (a whole dotted segment) that is effective for the query. */
  list(prefix: string, query: Omit<RuleQuery, 'pin'>): readonly ResolvedRule[];
  /** Every version of `key` defined for exactly `jurisdiction`, oldest first. */
  listVersions(key: string, jurisdiction: Jurisdiction): readonly RuleVersion[];
  /**
   * The loaded packs as metadata only: id, version, hash, jurisdiction, dates and the verified
   * flag. Never rules or values, so it cannot leak an unverified pack's content in production.
   */
  listPacks(): readonly PackSummary[];
  /**
   * The full pack for tooling and review. In `production` an unverified pack is refused
   * (RULE_PACK_UNVERIFIED), exactly like `resolve`; outside production any loaded pack is returned.
   */
  getPack(ref: PackRef): DeepReadonly<PackManifest>;
}

const queryShape = { jurisdiction: jurisdictionSchema, at: isoDateSchema };
const pinSchema = z.strictObject({
  pack_id: packIdSchema,
  version: semverSchema,
  content_hash: contentHashSchema,
});
const queryWithPinSchema = z.strictObject({ ...queryShape, pin: pinSchema.optional() });

const prefixSchema = z.string().regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/u, {
  error: 'must be one or more dotted lower-case segments',
});

const contextSchema = z.enum(['production', 'non_production']);

type ParsedQuery = z.infer<typeof queryWithPinSchema>;

function issuesOf(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
}

/** Validates a caller-supplied value, so a bad input is always a typed RULE_INVALID_QUERY. */
function parseInput<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new InvalidQueryError(`The ${what} is malformed.`, {
    cause: parsed.error,
    details: { issues: issuesOf(parsed.error) },
  });
}

function parseQuery(query: unknown): ParsedQuery {
  const parsed = queryWithPinSchema.safeParse(query);
  if (parsed.success) return parsed.data;
  throw new InvalidQueryError('The rule query is malformed.', {
    cause: parsed.error,
    details: {
      issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    },
  });
}

/**
 * Builds a registry from raw packs (parsed JSON). Loading validates everything and throws a
 * typed {@link RuleError} subclass on the first problem; see `loadPackSet`.
 */
export function createRuleRegistry(options: {
  readonly packs: readonly unknown[];
  readonly context: RegistryContext;
}): RuleRegistry {
  const context = parseInput(contextSchema, options.context, 'registry context');
  const packs = loadPackSet(parseInput(z.array(z.unknown()), options.packs, 'pack list'));
  const entries = indexRules(packs);
  const entriesByKey = Map.groupBy(entries, (entry) => entry.rule.key);
  const isProduction = context === 'production';

  function toResolved({ pack, rule, interval }: IndexedRule): ResolvedRule {
    const source = pack.sources.find((candidate) => candidate.id === rule.source);
    if (source === undefined) {
      // Unreachable for a loaded pack (the schema checks source ids); fail loudly if it ever is.
      throw new RuleNotFoundError(`Rule "${rule.key}" cites an unknown source.`, {
        pack_id: pack.pack_id,
      });
    }
    return {
      key: rule.key,
      value: rule.value,
      kind: rule.kind,
      jurisdiction: pack.jurisdiction,
      pack: packRefOf(pack),
      source,
      effective_from: interval.from,
      effective_to: interval.to,
      verified: isPackVerified(pack),
    };
  }

  function assertUsable(resolved: ResolvedRule): ResolvedRule {
    if (isProduction && !resolved.verified) {
      throw new UnverifiedPackError(
        `Rule "${resolved.key}" comes from pack ${resolved.pack.pack_id}@${resolved.pack.version}, ` +
          'which has unverified sources. It cannot be used in production.',
        { key: resolved.key, ...resolved.pack },
      );
    }
    return resolved;
  }

  /** The loaded pack with exactly this id, version and hash, or a typed error. */
  function findPack(ref: PackRef): DeepReadonly<PackManifest> {
    const pack = packs.find(
      (candidate) => candidate.pack_id === ref.pack_id && candidate.version === ref.version,
    );
    if (pack === undefined) {
      throw new PinnedPackNotFoundError(`Pack ${ref.pack_id}@${ref.version} is not loaded.`, {
        ...ref,
      });
    }
    if (pack.content_hash !== ref.content_hash) {
      throw new ContentHashMismatchError(
        `Pack ${ref.pack_id}@${ref.version} has different content than the reference recorded.`,
        { ...ref, loaded: pack.content_hash },
      );
    }
    return pack;
  }

  function resolvePinned(key: string, query: ParsedQuery, pin: PackRef): ResolvedRule {
    const pack = findPack(pin);
    const packJurisdiction = jurisdictionId(pack.jurisdiction);
    const applies = jurisdictionChain(query.jurisdiction).some(
      (j) => jurisdictionId(j) === packJurisdiction,
    );
    const match = applies
      ? entries.find(
          (entry) =>
            entry.pack === pack &&
            entry.rule.key === key &&
            intervalContains(entry.interval, query.at),
        )
      : undefined;
    if (match === undefined) {
      throw new RuleNotFoundError(
        `Pinned pack ${pin.pack_id}@${pin.version} has no rule "${key}" effective on ${query.at} ` +
          `for ${jurisdictionId(query.jurisdiction)}.`,
        { key, at: query.at, jurisdiction: jurisdictionId(query.jurisdiction), ...pin },
      );
    }
    return toResolved(match);
  }

  function resolveSearching(key: string, query: ParsedQuery): ResolvedRule {
    const candidates = entriesByKey.get(key) ?? [];
    for (const level of jurisdictionChain(query.jurisdiction)) {
      const levelId = jurisdictionId(level);
      const match = candidates.find(
        (entry) =>
          jurisdictionId(entry.pack.jurisdiction) === levelId &&
          intervalContains(entry.interval, query.at),
      );
      if (match) return toResolved(match);
    }
    throw new RuleNotFoundError(
      `No rule "${key}" is effective on ${query.at} for ${jurisdictionId(query.jurisdiction)}.`,
      {
        key,
        at: query.at,
        jurisdiction: jurisdictionId(query.jurisdiction),
        searched: jurisdictionChain(query.jurisdiction).map(jurisdictionId),
      },
    );
  }

  function resolveParsed(key: string, query: ParsedQuery): ResolvedRule {
    const resolved = query.pin
      ? resolvePinned(key, query, query.pin)
      : resolveSearching(key, query);
    return assertUsable(resolved);
  }

  function resolve(rawKey: string, rawQuery: RuleQuery): ResolvedRule {
    const key = parseInput(ruleKeySchema, rawKey, 'rule key');
    return resolveParsed(key, parseQuery(rawQuery));
  }

  return {
    resolve,

    resolveAs(key, type, query) {
      const resolved = resolve(key, query);
      if (!hasValueType(resolved, type)) {
        throw new ValueTypeMismatchError(
          `Rule "${key}" is a ${resolved.value.type}, not a ${type}.`,
          {
            key,
            expected: type,
            actual: resolved.value.type,
          },
        );
      }
      return resolved;
    },

    list(rawPrefix, rawQuery) {
      const prefix = parseInput(prefixSchema, rawPrefix, 'rule key prefix');
      const query = parseQuery(rawQuery);
      const keys = [...entriesByKey.keys()]
        .filter((key) => key === prefix || key.startsWith(`${prefix}.`))
        .sort();
      const resolved: ResolvedRule[] = [];
      for (const key of keys) {
        try {
          resolved.push(resolveParsed(key, query));
        } catch (error) {
          // "Nothing effective for this key on this date" is an expected gap in a listing;
          // every other failure (for example an unverified pack in production) must surface.
          if (!(error instanceof RuleNotFoundError)) throw error;
        }
      }
      return resolved;
    },

    listVersions(rawKey, rawJurisdiction) {
      const key = parseInput(ruleKeySchema, rawKey, 'rule key');
      const jurisdiction = parseInput(jurisdictionSchema, rawJurisdiction, 'jurisdiction');
      const jurisdictionKey = jurisdictionId(jurisdiction);
      return (entriesByKey.get(key) ?? [])
        .filter((entry) => jurisdictionId(entry.pack.jurisdiction) === jurisdictionKey)
        .map((entry) => {
          const { pack, effective_from, effective_to, verified } = toResolved(entry);
          return { pack, effective_from, effective_to, verified };
        })
        .sort((a, b) =>
          a.effective_from < b.effective_from ? -1 : a.effective_from > b.effective_from ? 1 : 0,
        );
    },

    listPacks: () =>
      packs.map((pack) => ({
        pack_id: pack.pack_id,
        version: pack.version,
        content_hash: pack.content_hash,
        jurisdiction: pack.jurisdiction,
        effective_from: pack.effective_from,
        effective_to: pack.effective_to,
        verified: isPackVerified(pack),
      })),

    getPack(rawRef) {
      const ref = parseInput(pinSchema, rawRef, 'pack reference');
      const pack = findPack(ref);
      if (isProduction && !isPackVerified(pack)) {
        throw new UnverifiedPackError(
          `Pack ${ref.pack_id}@${ref.version} has unverified sources. Its content cannot be read in production.`,
          { ...ref },
        );
      }
      return pack;
    },
  };
}
