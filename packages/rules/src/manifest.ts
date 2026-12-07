import { z } from 'zod';
import {
  describeInterval,
  intervalsOverlap,
  intervalWithin,
  isoDateSchema,
  type DateInterval,
} from './dates.js';
import { jurisdictionSchema } from './jurisdiction.js';

/** `sha256:` followed by 64 lower-case hex digits. See `content-hash.ts`. */
export const contentHashSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/u, {
  error: 'must be "sha256:" followed by 64 lower-case hex digits',
});

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
export const semverSchema = z
  .string()
  .regex(SEMVER, { error: 'must be a semantic version, e.g. 1.2.0' });

export const packIdSchema = z.string().regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/u, {
  error: 'must be lower-case words joined by "." or "-"',
});

/** Dotted, lower-case key, e.g. `labour.overtime.night_multiplier`. */
export const ruleKeySchema = z.string().regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/u, {
  error: 'must be a dotted lower-case key such as labour.overtime.night_multiplier',
});

/**
 * An official source (ADR-0006: every rule has a source URL, a verification date and a
 * verifier). A source marked `verified` must say who verified it and when.
 */
export const sourceSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/u, { error: 'must be a short lower-case id' }),
    title: z.string().min(1),
    issuer: z.string().min(1),
    url: z.url(),
    retrieved_on: isoDateSchema,
    verified: z.boolean(),
    verified_by: z.string().min(1).optional(),
    verified_on: isoDateSchema.optional(),
  })
  .refine(
    (source) =>
      !source.verified || (source.verified_by !== undefined && source.verified_on !== undefined),
    {
      error: 'a verified source needs verified_by and verified_on',
      path: ['verified'],
    },
  );
export type RuleSource = z.infer<typeof sourceSchema>;

/**
 * Typed rule values. Money is integer minor units plus a currency, percentages are
 * basis points (500 = 5%): never floats for amounts (Standards §8).
 */
export const ruleValueSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('number'),
    value: z.number(),
    unit: z.string().min(1).optional(),
  }),
  z.strictObject({ type: z.literal('boolean'), value: z.boolean() }),
  z.strictObject({ type: z.literal('string'), value: z.string() }),
  z.strictObject({
    type: z.literal('money'),
    amount_minor: z.number().int(),
    currency: z.string().regex(/^[A-Z]{3}$/u, { error: 'must be an ISO 4217 code such as AED' }),
  }),
  z.strictObject({ type: z.literal('percentage_bp'), basis_points: z.number().int().min(0) }),
  z.strictObject({ type: z.literal('parameters'), value: z.record(z.string(), z.json()) }),
]);
export type RuleValue = z.infer<typeof ruleValueSchema>;
export type RuleValueType = RuleValue['type'];

/**
 * `statutory` entries bind everyone; tenants may only override `contractual_default`
 * entries per project (ADR-0006, spec 01 §6.9). This library only carries the flag.
 */
export const RULE_KINDS = ['statutory', 'contractual_default'] as const;

/**
 * `most_specific_wins` (default): a free-zone rule beats an emirate rule beats a federal one.
 * `binding`: the rule may NOT be overridden by a more specific jurisdiction. A pack set in which
 * a more specific pack defines the same key on an overlapping date is rejected at load.
 */
export const PRECEDENCES = ['most_specific_wins', 'binding'] as const;

export const ruleEntrySchema = z.strictObject({
  key: ruleKeySchema,
  value: ruleValueSchema,
  kind: z.enum(RULE_KINDS),
  precedence: z.enum(PRECEDENCES).optional(),
  /** Id of one of the pack's `sources`. */
  source: z.string().min(1),
  /** Defaults to the pack's own interval. Must lie within it. */
  effective_from: isoDateSchema.optional(),
  effective_to: isoDateSchema.optional(),
  note: z.string().min(1).optional(),
});
export type RuleEntry = z.infer<typeof ruleEntrySchema>;

const packShape = {
  pack_id: packIdSchema,
  title: z.string().min(1),
  jurisdiction: jurisdictionSchema,
  version: semverSchema,
  effective_from: isoDateSchema,
  effective_to: isoDateSchema.optional(),
  sources: z.array(sourceSchema).min(1),
  rules: z.array(ruleEntrySchema).min(1),
};

/** Paths of strings (and object keys) that are not NFC or not well-formed UTF-16. */
export function findTextProblems(
  value: unknown,
  path: (string | number)[] = [],
): (string | number)[][] {
  if (typeof value === 'string') {
    return value.normalize('NFC') === value && value.isWellFormed() ? [] : [path];
  }
  if (Array.isArray(value))
    return value.flatMap((item, index) => findTextProblems(item, [...path, index]));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, member]) => [
      ...findTextProblems(key, [...path, `${key} (key)`]),
      ...findTextProblems(member, [...path, key]),
    ]);
  }
  return [];
}

function checkPackInvariants(
  pack: {
    effective_from: string;
    effective_to?: string | undefined;
    sources: readonly RuleSource[];
    rules: readonly RuleEntry[];
  },
  context: z.RefinementCtx,
): void {
  const issue = (message: string, path: (string | number)[]): void => {
    context.addIssue({ code: 'custom', message, path });
  };
  for (const problemPath of findTextProblems(pack)) {
    issue('text must be Unicode NFC and well-formed (re-save the pack normalised)', problemPath);
  }
  const packInterval: DateInterval = { from: pack.effective_from, to: pack.effective_to };
  if (pack.effective_to !== undefined && pack.effective_to <= pack.effective_from) {
    issue('effective_to must be after effective_from (the interval is half-open)', [
      'effective_to',
    ]);
  }
  const sourceIds = new Set<string>();
  pack.sources.forEach((source, index) => {
    if (sourceIds.has(source.id))
      issue(`duplicate source id "${source.id}"`, ['sources', index, 'id']);
    sourceIds.add(source.id);
  });
  pack.rules.forEach((rule, index) => {
    if (!sourceIds.has(rule.source))
      issue(`unknown source "${rule.source}"`, ['rules', index, 'source']);
    const interval = ruleInterval(pack, rule);
    if (interval.to !== undefined && interval.to <= interval.from) {
      issue('rule effective_to must be after effective_from', ['rules', index, 'effective_to']);
    } else if (!intervalWithin(interval, packInterval)) {
      issue(
        `rule interval ${describeInterval(interval)} is outside the pack interval ${describeInterval(packInterval)}`,
        ['rules', index],
      );
    }
  });
  pack.rules.forEach((rule, index) => {
    for (let other = index + 1; other < pack.rules.length; other += 1) {
      const candidate = pack.rules[other];
      if (
        candidate?.key === rule.key &&
        intervalsOverlap(ruleInterval(pack, rule), ruleInterval(pack, candidate))
      ) {
        issue(`rule "${rule.key}" is defined twice for overlapping dates`, ['rules', other]);
      }
    }
  });
}

/** Effective interval of a rule entry: its own dates, else the pack's. */
export function ruleInterval(
  pack: { effective_from: string; effective_to?: string | undefined },
  rule: Pick<RuleEntry, 'effective_from' | 'effective_to'>,
): DateInterval {
  return {
    from: rule.effective_from ?? pack.effective_from,
    to: rule.effective_to ?? pack.effective_to,
  };
}

/** A pack as authored, before its content hash is computed. */
export const packDraftSchema = z.strictObject(packShape).superRefine(checkPackInvariants);
export type PackDraft = z.infer<typeof packDraftSchema>;

/**
 * A rule pack manifest (ADR-0006): versioned, effective-dated data for one jurisdiction.
 * A pack is identified by `pack_id` + `version` + `content_hash` and is immutable once released.
 */
export const packManifestSchema = z
  .strictObject({ ...packShape, content_hash: contentHashSchema })
  .superRefine(checkPackInvariants);
export type PackManifest = z.infer<typeof packManifestSchema>;

/** Exact identity of a released pack. Store it with every computation that used a rule. */
export interface PackRef {
  readonly pack_id: string;
  readonly version: string;
  readonly content_hash: string;
}

export function packRefOf(
  pack: Pick<PackManifest, 'pack_id' | 'version' | 'content_hash'>,
): PackRef {
  return { pack_id: pack.pack_id, version: pack.version, content_hash: pack.content_hash };
}

/** A pack is verified only when every one of its sources has been verified by a named person. */
export function isPackVerified(pack: {
  readonly sources: readonly { readonly verified: boolean }[];
}): boolean {
  return pack.sources.every((source) => source.verified);
}
