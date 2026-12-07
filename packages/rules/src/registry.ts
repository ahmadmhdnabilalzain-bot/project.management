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
  /** The loaded packs, for diagnostics and tooling. */
  listPacks(): readonly DeepReadonly<PackManifest>[];
}

const queryShape = { jurisdiction: jurisdictionSchema, at: isoDateSchema };
const pinSchema = z.strictObject({
  pack_id: packIdSchema,
  version: semverSchema,
  content_hash: contentHashSchema,
});
const queryWithPinSchema = z.strictObject({ ...queryShape, pin: pinSchema.optional() });

type ParsedQuery = z.infer<typeof queryWithPinSchema>;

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
  const packs = loadPackSet(options.packs);
  const entries = indexRules(packs);
  const entriesByKey = Map.groupBy(entries, (entry) => entry.rule.key);
  const isProduction = options.context === 'production';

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

  function resolvePinned(key: string, query: ParsedQuery, pin: PackRef): ResolvedRule {
    const pack = packs.find(
      (candidate) => candidate.pack_id === pin.pack_id && candidate.version === pin.version,
    );
    if (pack === undefined) {
      throw new PinnedPackNotFoundError(
        `Pinned pack ${pin.pack_id}@${pin.version} is not loaded.`,
        { ...pin },
      );
    }
    if (pack.content_hash !== pin.content_hash) {
      throw new ContentHashMismatchError(
        `Pinned pack ${pin.pack_id}@${pin.version} has different content than the pin recorded.`,
        { ...pin, loaded: pack.content_hash },
      );
    }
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

  function resolve(key: string, rawQuery: RuleQuery): ResolvedRule {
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

    list(prefix, rawQuery) {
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

    listVersions(key, jurisdiction) {
      const jurisdictionKey = jurisdictionId(jurisdictionSchema.parse(jurisdiction));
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

    listPacks: () => packs,
  };
}
