import { CASTING_WINDOW_KEY, castingWindowEntrySchema } from './casting-window-entry.js';
import { clockEntrySchema, recurringCertificateEntrySchema } from './clock-entry.js';
import { parseAuthorityKey, requirementKey } from './key-families.js';
import { type RequirementEntry, requirementEntrySchema } from './requirement-entry.js';

/**
 * Checks a rule pack against the authority key families (authority design §2.3) on top of the
 * generic checks `@pm/rules` already runs at load. Pure: it returns every issue at once, and
 * `assertValidAuthorityPack` throws one error that lists them.
 *
 * Demo packs are synthetic (ADR-0006: nothing in a pack is law until a person verified it). A pack
 * whose id starts with `demo-` must say so in its title, must stay unverified, and may use only
 * `demo.*` authority keys, so it cannot be mistaken for a real authority's rules. The reverse holds
 * too: a real pack never uses a `demo.*` authority key.
 */

export const DEMO_PACK_PREFIX = 'demo-';
export const DEMO_AUTHORITY_PREFIX = 'demo.';
export const DEMO_TITLE_PREFIX = 'DEMO ONLY';

export const AUTHORITY_PACK_ISSUE_CODES = [
  'NOT_AUTHORITY_KEY',
  'UNKNOWN_FAMILY',
  'BAD_SLUG',
  'UNEXPECTED_SLUG',
  'VALUE_NOT_PARAMETERS',
  'ENTRY_INVALID',
  'ENTRY_SCHEMA_VERSION_MISSING',
  'DEPENDS_ON_UNKNOWN',
  'DEPENDS_ON_CYCLE',
  'DEMO_PACK_UNMARKED',
  'DEMO_PACK_VERIFIED',
  'DEMO_AUTHORITY_KEY_REQUIRED',
  'DEMO_AUTHORITY_IN_REAL_PACK',
  'DUPLICATE_ENTRY',
  'SLUG_ALREADY_INHERITED',
  'REFERENCE_OUTSIDE_JURISDICTION',
] as const;
export type AuthorityPackIssueCode = (typeof AUTHORITY_PACK_ISSUE_CODES)[number];

export interface AuthorityPackIssue {
  readonly code: AuthorityPackIssueCode;
  /** The rule key the issue is about, or `null` for a pack-level issue. */
  readonly key: string | null;
  readonly message: string;
}

/** The part of a pack this check reads. A `PackDraft` and a `PackManifest` both fit. */
export interface ValidatablePack {
  readonly pack_id: string;
  readonly title: string;
  readonly jurisdiction?: { readonly level: string; readonly emirate?: string };
  readonly sources: readonly { readonly verified: boolean }[];
  readonly rules: readonly {
    readonly key: string;
    readonly value: { readonly type: string; readonly value?: unknown };
  }[];
}

export class AuthorityPackError extends Error {
  readonly code = 'AUTHORITY_PACK_INVALID';
  readonly issues: readonly AuthorityPackIssue[];

  constructor(packId: string, issues: readonly AuthorityPackIssue[]) {
    const lines = issues.map((issue) => `${issue.code} ${issue.key ?? '(pack)'}: ${issue.message}`);
    super(`Authority pack "${packId}" is invalid (${String(issues.length)}):\n${lines.join('\n')}`);
    this.name = 'AuthorityPackError';
    this.issues = issues;
  }
}

interface Collected {
  readonly issues: AuthorityPackIssue[];
  /** Requirement slug to its parsed entry, for the cross-entry checks. */
  readonly requirements: Map<string, RequirementEntry>;
  /** Keys of the packs this one includes through the jurisdiction chain. */
  readonly inherited: Set<string>;
}

function add(
  collected: Collected,
  code: AuthorityPackIssueCode,
  key: string | null,
  message: string,
): void {
  collected.issues.push({ code, key, message });
}

/** The reference ids each pack may cite: federal ones everywhere, an emirate's only at home. */
const REFERENCE_PREFIXES: Readonly<Record<string, string>> = {
  abu_dhabi: 'AUH',
  dubai: 'DXB',
  sharjah: 'SHJ',
  ajman: 'AJM',
  umm_al_quwain: 'UAQ',
  ras_al_khaimah: 'RAK',
  fujairah: 'FUJ',
};

function checkReferences(
  collected: Collected,
  key: string,
  references: readonly string[],
  jurisdiction: ValidatablePack['jurisdiction'],
): void {
  if (jurisdiction === undefined) return;
  const local = jurisdiction.emirate;
  const allowed = ['FED', ...(local === undefined ? [] : [REFERENCE_PREFIXES[local] ?? ''])];
  for (const id of references) {
    if (!allowed.includes(id.split('-')[0] ?? '')) {
      add(
        collected,
        'REFERENCE_OUTSIDE_JURISDICTION',
        key,
        `"${id}" is not an entry of this jurisdiction or a federal one.`,
      );
    }
  }
}

const OTHER_FAMILY_SCHEMAS = {
  clock: clockEntrySchema,
  recurring_certificate: recurringCertificateEntrySchema,
} as const;

function addParseIssues(
  collected: Collected,
  key: string,
  issues: readonly { readonly path: PropertyKey[]; readonly message: string }[],
): void {
  for (const issue of issues) {
    add(
      collected,
      'ENTRY_INVALID',
      key,
      `${issue.path.map(String).join('.') || '(entry)'}: ${issue.message}`,
    );
  }
}

/** Version 2 clocks and recurring certificates are read strictly. */
function checkOtherFamily(
  collected: Collected,
  rule: ValidatablePack['rules'][number],
  family: string,
  jurisdiction: ValidatablePack['jurisdiction'],
): void {
  const version = (rule.value.value as { schema?: unknown } | null)?.schema;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    add(
      collected,
      'ENTRY_SCHEMA_VERSION_MISSING',
      rule.key,
      'The entry needs an integer "schema" of at least 1.',
    );
    return;
  }
  if (rule.key === CASTING_WINDOW_KEY) {
    const window = castingWindowEntrySchema.safeParse(rule.value.value);
    if (!window.success) addParseIssues(collected, rule.key, window.error.issues);
    return;
  }
  if (version !== 2 || (family !== 'clock' && family !== 'recurring_certificate')) return;
  const parsed = OTHER_FAMILY_SCHEMAS[family].safeParse(rule.value.value);
  if (parsed.success) {
    checkReferences(collected, rule.key, parsed.data.basis.references, jurisdiction);
  } else {
    addParseIssues(collected, rule.key, parsed.error.issues);
  }
}

function checkEntry(
  collected: Collected,
  rule: ValidatablePack['rules'][number],
  isDemo: boolean,
  jurisdiction: ValidatablePack['jurisdiction'],
): void {
  const parsedKey = parseAuthorityKey(rule.key);
  if (!parsedKey.ok) {
    add(collected, parsedKey.problem, rule.key, `"${rule.key}" is not a valid authority key.`);
    return;
  }
  if (rule.value.type !== 'parameters') {
    add(
      collected,
      'VALUE_NOT_PARAMETERS',
      rule.key,
      'Authority entries use value type "parameters".',
    );
    return;
  }
  if (parsedKey.family !== 'requirement') {
    checkOtherFamily(collected, rule, parsedKey.family, jurisdiction);
    return;
  }
  const parsed = requirementEntrySchema.safeParse(rule.value.value);
  if (!parsed.success) {
    addParseIssues(collected, rule.key, parsed.error.issues);
    return;
  }
  const entry = parsed.data;
  if (parsedKey.slug !== null) collected.requirements.set(parsedKey.slug, entry);
  if (entry.schema === 2) {
    checkReferences(collected, rule.key, entry.basis.references, jurisdiction);
  }
  const isDemoAuthority = entry.authorityKey.startsWith(DEMO_AUTHORITY_PREFIX);
  if (isDemo && !isDemoAuthority) {
    add(
      collected,
      'DEMO_AUTHORITY_KEY_REQUIRED',
      rule.key,
      `A demo pack uses "${DEMO_AUTHORITY_PREFIX}*" authority keys only.`,
    );
  }
  if (!isDemo && isDemoAuthority) {
    add(
      collected,
      'DEMO_AUTHORITY_IN_REAL_PACK',
      rule.key,
      'A real pack must not use a demo authority key.',
    );
  }
}

function checkDependencies(collected: Collected): void {
  for (const [slug, entry] of collected.requirements) {
    for (const dependency of entry.dependsOn) {
      if (!collected.requirements.has(dependency) && !collected.inherited.has(dependency)) {
        add(
          collected,
          'DEPENDS_ON_UNKNOWN',
          requirementKey(slug),
          `dependsOn "${dependency}" is not a requirement in this pack.`,
        );
      }
    }
  }
  // Depth-first search with the usual three colours. Each cycle is reported once, at the entry that closes it.
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (slug: string): void => {
    state.set(slug, 'visiting');
    for (const dependency of collected.requirements.get(slug)?.dependsOn ?? []) {
      if (!collected.requirements.has(dependency)) continue;
      const seen = state.get(dependency);
      if (seen === 'visiting') {
        add(
          collected,
          'DEPENDS_ON_CYCLE',
          requirementKey(slug),
          `dependsOn "${dependency}" closes a cycle.`,
        );
      } else if (seen === undefined) {
        visit(dependency);
      }
    }
    state.set(slug, 'done');
  };
  for (const slug of collected.requirements.keys()) {
    if (!state.has(slug)) visit(slug);
  }
}

/** Two entries of one authority with one title say the same thing twice. */
function checkDuplicates(collected: Collected): void {
  const seen = new Map<string, string>();
  for (const [slug, entry] of collected.requirements) {
    const same = `${entry.authorityKey}|${entry.title.en.trim().toLowerCase()}`;
    const first = entry.schema === 2 ? seen.get(same) : undefined;
    if (first !== undefined) {
      add(collected, 'DUPLICATE_ENTRY', requirementKey(slug), `Says the same as "${first}".`);
    }
    seen.set(same, slug);
    if (collected.inherited.has(slug)) {
      add(
        collected,
        'SLUG_ALREADY_INHERITED',
        requirementKey(slug),
        'An included pack has this slug, so this entry would hide it.',
      );
    }
  }
}

/** `included` is the pack this one reads through the jurisdiction chain (the federal pack). */
export function validateAuthorityPack(
  pack: ValidatablePack,
  included?: ValidatablePack,
): readonly AuthorityPackIssue[] {
  const inherited = new Set(
    (included?.rules ?? []).flatMap((rule) => {
      const key = parseAuthorityKey(rule.key);
      return key.ok && key.family === 'requirement' && key.slug !== null ? [key.slug] : [];
    }),
  );
  const collected: Collected = { issues: [], requirements: new Map(), inherited };
  const isDemo = pack.pack_id.startsWith(DEMO_PACK_PREFIX);
  if (isDemo && !pack.title.startsWith(DEMO_TITLE_PREFIX)) {
    add(
      collected,
      'DEMO_PACK_UNMARKED',
      null,
      `A demo pack title starts with "${DEMO_TITLE_PREFIX}".`,
    );
  }
  if (isDemo && pack.sources.some((source) => source.verified)) {
    add(
      collected,
      'DEMO_PACK_VERIFIED',
      null,
      'A demo pack is synthetic, so no source may be verified.',
    );
  }
  for (const rule of pack.rules) checkEntry(collected, rule, isDemo, pack.jurisdiction);
  checkDependencies(collected);
  checkDuplicates(collected);
  return collected.issues;
}

/** Throws `AuthorityPackError` listing every issue, or returns when the pack is valid. */
export function assertValidAuthorityPack(pack: ValidatablePack, included?: ValidatablePack): void {
  const issues = validateAuthorityPack(pack, included);
  if (issues.length > 0) throw new AuthorityPackError(pack.pack_id, issues);
}
