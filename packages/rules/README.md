# @pm/rules

Pure TypeScript library that validates, loads and resolves **regulatory rule
packs** ([ADR-0006](../../docs/decisions/0006-uae-regulatory-rule-packs.md)).
Payroll, VAT, HSE (the midday break) and the SLA calendar all ask it for
jurisdiction rules, so no business module embeds a statutory constant. It has no
database, no HTTP and no NestJS. The `rules` module in the API (spec 01 §6.9)
will wrap it.

> **Every rule value needs professional verification before production use.** Nothing in
> a pack is law until a named person has checked its source and the value, and regulated
> outputs (payroll and WPS, VAT, corporate tax) also need professional review before go-live
> (ADR-0006, threat model D-13). `verified: true` is a claim by a human, not by this library.

## Use

```ts
import { createRuleRegistry, emirate } from '@pm/rules';

// Packs are parsed JSON. Loading validates everything and throws a typed RuleError.
const rules = createRuleRegistry({ packs: loadedJson, context: 'production' });

const rule = rules.resolveAs('labour.overtime.night_multiplier', 'number', {
  jurisdiction: emirate('dubai'),
  at: '2026-07-01', // a UAE calendar day, YYYY-MM-DD
});
rule.value.value; // the number
rule.pack; // { pack_id, version, content_hash }: store this with the computation
```

To reproduce a historical result later, pass the stored `rule.pack` back as `pin`.
Resolution then comes from that exact pack, or it throws. It never searches or falls back.

Turn an instant into the day rules apply to with `toUaeCalendarDate(date)` (Asia/Dubai,
UTC+4). Do not write your own conversion: 2026-03-01T20:00:00Z is already 2 March in Dubai.

### Relation to spec 01 §6.9

Spec 01 sketches `rules.get(key, { jurisdiction, at, projectId? })`. This library's
`resolve` / `resolveAs` are the pure part of that: they know nothing about tenants or
projects. The `rules` module wrapper owns the `projectId` step, that is the tenant's
per-project override of a `contractual_default` entry (a `statutory` entry is never
overridable). `list` and `listVersions` match the spec's `rules.list` and `rules.listVersions`.

A pinned `resolve` (with `pin`) deliberately **ignores precedence and `binding`**: it
answers from the pinned pack alone (whose jurisdiction must still be in the requested
jurisdiction's chain), because exact reproduction of an old result must not change when
newer, more specific packs are added later.

## Authority key families

`src/authority/` holds the pure part of the authority module (authority design §2.3): the key families
(`authority.requirement.<slug>` and five more), the requirement entry schema, `validateAuthorityPack`
(including the rules that keep a synthetic `demo-` pack from passing as real), the predicate evaluation
and `deriveRequirementChanges`, the deterministic plan the API generator applies. It recomputes on a rerun whatever no person has decided (applicability by the predicates stored on the row), and withdraws nothing when no rules are in force. A predicate that does not fit its attribute is refused when a pack loads. `DEMO_AUTHORITY_PACK`
is synthetic and unverified: a production registry refuses it. Real packs need a cited, verified source.

## Model

| Concept | Rule |
| --- | --- |
| Pack | One jurisdiction, a semver `version`, an effective interval, `sources` and typed `rules`. Identified by `pack_id` + `version` + `content_hash` and immutable once released. |
| Jurisdiction | `federal`, an `emirate`, or a `free_zone` inside an emirate. Chain, most specific first: free zone, emirate, federal. |
| Dates | Half-open `[effective_from, effective_to)`: `effective_to` is the first day it no longer applies, so a successor pack starts on that same day with no gap and no overlap. Omit `effective_to` for open-ended. A rule entry may narrow the pack's dates. |
| Precedence | The most specific jurisdiction with a rule in force on the date wins. A rule marked `precedence: "binding"` cannot be overridden: a pack set where a more specific pack defines the same key on overlapping dates is rejected at load. |
| Kind | `statutory` or `contractual_default`. This library only carries the flag; tenant overrides of contractual defaults belong to the `rules` module. |
| Values | `number`, `boolean`, `string`, `money` (integer minor units plus currency), `percentage_bp` (basis points) and `parameters` (JSON object). |
| Verification | A source is verified only with `verified_by` and `verified_on`. A pack is verified only when every source is. |
| Hash | `sha256:` over the UTF-8 bytes of the canonical JSON (sorted keys) of the pack without its `content_hash`. `sealPack(draft)` computes it. SHA-256 sits behind one port, `sha256(bytes)`; pass another implementation to `computeContentHash` (WebCrypto, pure JS) and every hash stays the same. |
| Text | Every string and object key in a pack must be Unicode **NFC** and well-formed. Text is hashed as given, so `é` and `e` plus a combining accent would hash differently, and a pack re-saved by another tool would break the pins that point at it. The loader rejects such a pack with `RULE_PACK_INVALID`; normalise with `text.normalize('NFC')` when authoring. |

## How to add or change a pack

1. **Author a draft** JSON: `pack_id`, `title`, `jurisdiction`, `version`, `effective_from`, optional `effective_to`, `sources` and `rules`, without `content_hash`. Use NFC text.
2. **Seal it:** `sealPack(draft)` validates the draft and returns the manifest with its `content_hash`. Commit the sealed JSON in a reviewed change (a rule-pack migration with its source citation).
3. **Verify the source by hand.** Set `verified: true` with `verified_by` and `verified_on` on a source **only after a human has read the official text and checked the value**. Leave `verified: false` until then; production refuses such a pack.
4. **Supersede cleanly.** To replace a value, publish a new pack and end the predecessor with `effective_to` equal to the new pack's `effective_from` (half-open: no gap, no overlap). A pack that overlaps another for the same key and jurisdiction is rejected at load.
5. **Bump the version** (semver). A pack is identified by `pack_id` + `version` + `content_hash`.
6. **Never edit a released pack.** Any edit changes its hash, breaks every pin that points at it, and is refused at load. Fix a mistake by releasing a new version.

## Errors

Every failure is a `RuleError` with a stable `code` (`RULE_ERROR_CODES`) and `details` that reproduce it.

| Code | When |
| --- | --- |
| `RULE_NOT_FOUND` | No rule in force for the key, jurisdiction and date. There is never a default value. |
| `RULE_PACKS_OVERLAP` | Two packs define the same key for the same jurisdiction on overlapping dates (at load). |
| `RULE_PACK_UNVERIFIED` | A pack with an unverified source was used with `context: "production"`. |
| `RULE_PACK_HASH_MISMATCH` | A pack was edited after release, or a pin's hash differs from the loaded pack. |
| `RULE_PACK_INVALID` | A pack does not match the manifest schema. |
| `RULE_PACK_DUPLICATE` | The same `pack_id` and `version` was loaded twice. |
| `RULE_PRECEDENCE_CONFLICT` | A more specific pack overrides a `binding` rule. |
| `RULE_PINNED_PACK_NOT_FOUND` | A pin names a pack version that is not loaded. |
| `RULE_VALUE_TYPE_MISMATCH` | `resolveAs` found a value of another type. |
| `RULE_INVALID_QUERY` | The jurisdiction, date or pin in a query is malformed. |

`context` is required and has no default: `"production"` refuses unverified packs,
`"non_production"` serves them (development, tests, reviewing a draft). The guard covers
every way to read a pack's content: `resolve`, `resolveAs`, `list`, pinned lookups and
`getPack`. `listPacks()` returns metadata only (id, version, hash, jurisdiction, dates, the
verified flag), never rules, so it is safe in production. Every failure, including a
malformed key, date or jurisdiction passed to any method, is a `RuleError`, never a raw `ZodError`.

## Fixtures are synthetic

Everything under `test/fixtures` is invented: keys start with `example.`, values are
obviously fake and no source is real. **No real UAE legal value lives in this
package.** Real values arrive as reviewed data, with a verified source, from the
`rules` module's seed migrations, and need professional review first (threat model D-13).

## Develop

```bash
pnpm --filter @pm/rules test    # unit + property tests, with coverage thresholds
pnpm --filter @pm/rules build
```

- Coverage is enforced in `vitest.config.ts`: at least 90% branches on the resolver (`registry.ts`) and the load-time checks (`pack-set.ts`).
- `fast-check` (a devDependency of this package only) is used because the resolver is interval logic where boundary mistakes are easy: properties check that the date that falls in exactly one pack's interval always resolves to that pack, and that pinning always reproduces a result.
- A frozen golden hash vector in `src/content-hash.test.ts` fails if canonicalisation ever changes, which would invalidate every released pack.
