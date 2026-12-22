# @pm/forms

Pure TypeScript package behind the forms builder: the **definition DSL**, the **publish-time
lint**, the **sandboxed expression engine**, and **compile, validate and hash**. No database, no
HTTP, no DOM, no Node built-ins, no clock and no randomness, so the API, the web app and (in R2)
the mobile app run the same code. Design:
[`docs/design/forms-builder.md`](../../docs/design/forms-builder.md), slices FS-1 to FS-3 (§9).

> **Form definitions are tenant-authored input.** Anything that runs a definition's
> expression treats it as hostile. Read [Security model](#security-model) before changing
> `src/expr`.

## Use

```ts
import { FormDefinitionError, lintDefinition, parse, evaluate } from '@pm/forms';

// Publish: parse against the DSL schema, then run every lint rule. All problems come back at once.
const result = lintDefinition(json, {
  catalogue, // units, permissions, workflow templates, host and party types (owned by other modules)
  computedFieldsEnabled: true, // explicit: whether R1 ships computed fields is the leader's call (FQ-1)
  earlierVersions, // every earlier published version of this definition, retired ones included
});
if (!result.ok) throw new FormDefinitionError(result.issues); // code FORM_DEFINITION_INVALID

// Expressions on their own (the resolve pass calls the same functions).
const expr = parse("cover_ok == 'yes' && sum(lap_tests.lap_mm) > 100");
evaluate(
  expr,
  new Map([
    ['cover_ok', 'yes'],
    ['lap_tests.lap_mm', [100, 250]],
  ]),
);
```

`@pm/forms` exports the whole surface. `@pm/forms/expr` exports the expression engine alone.
`@pm/forms/vectors/expressions.json` and `@pm/forms/vectors/forms.json` are the shared conformance fixtures.

## Layout

| Path            | Owns                                                                                  |
| --------------- | ------------------------------------------------------------------------------------- |
| `src/dsl/`      | The Zod definition schema (`FormDefinition`), limits, key patterns, bilingual text.   |
| `src/lint/`     | `lintDefinition`, `assertDefinition`, `LINT_CODES`, one file per rule family.         |
| `src/expr/`     | Tokenizer, Pratt parser, type checker, interpreter, budgets, dependency order, dates. |
| `src/compile/`  | `compileForm` and the bounded `createFormCompiler` cache.                             |
| `src/answers/`  | Leaf schemas, structure, `resolveForm`, `validateAnswers`, rules, JSON Schema export. |
| `src/hash/`     | The normalised definition and `contentHash`.                                          |
| `src/messages/` | English and Arabic text for every error code.                                         |
| `vectors/`      | Conformance vectors for expressions, forms and the canonical JSON form.               |
| `test/`         | Lint cases (one per code), golden definitions, source scan and the answer tests.      |

## Compile, validate and hash

```ts
import { contentHash, createFormCompiler, describeFormError, validateAnswers } from '@pm/forms';

const compiler = createFormCompiler(); // one per process
// Cached by version id unless the state is 'draft'.
const compiled = compiler.compile({ versionId, state: 'published', definition });

const result = validateAnswers(compiled, body.values, {
  mode: 'submit', // 'draft' enforces no minimum; 'lock' is submit without the signature fields
  notFuture: { today, latestInstant }, // the caller's clock; `null` skips the check (client only)
});
result.values; // canonical answers with the server's computed values
result.issues; // { code, path: ['values', section, rowId, field], params, message? }
describeFormError(result.issues[0].code, 'ar', result.issues[0].params);

contentHash(compiled, { canonicalise: canonicalizeJson, sha256Hex }); // 'sha256:…'
```

- **Refused or hidden means absent.** Such an answer is reported and left out of
  `result.values`. Use `values` only when `ok` is true.
- **`compileForm` is not the publish gate.** It checks the schema, unique keys and expressions.
  Publishing runs `lintDefinition`, which knows the catalogues.
- **References** (location, pin, attachment and signature ids) are checked for shape only. The
  server must still check that the caller may see each one.
- **Rules** are reported by `validateAnswers`. `resolveForm` returns visibility, required flags,
  computed values and structure issues.
- **Signatures.** No expression may read a signature field, so `lock` and `submit` cannot
  disagree. In `lock` mode signature fields are neither asked for nor returned.
- **Bounds.** At most `maxIssues` (200) problems are listed, then `ISSUES_TRUNCATED`.
- **Budget.** When one pass runs out of steps, the result carries the `EXPR_BUDGET` issue and no
  judgement about fields it did not evaluate.
- **The hash** ignores member order, written-out defaults, the order of sets, the spelling of
  decimal bounds and the spacing or brackets of expressions. Changing those rules means raising
  `DEFINITION_HASH_FORMAT`.

| Answer code                                         | Meaning                                                   |
| --------------------------------------------------- | --------------------------------------------------------- |
| `FIELD_UNKNOWN`, `FIELD_INVALID`                    | No such key, or the wrong shape.                          |
| `FIELD_TOO_LONG`, `FIELD_OUT_OF_RANGE`              | Over the length, or outside `min` and `max`.              |
| `FIELD_SCALE`, `FIELD_IN_FUTURE`                    | Too many decimals, or a date after the caller's clock.    |
| `FIELD_OPTION_UNKNOWN`, `FIELD_OPTION_RETIRED`      | Not an option, or no longer offered.                      |
| `FIELD_SELECTION_COUNT`, `FIELD_ATTACHMENT_COUNT`   | Too few (submit) or too many.                             |
| `FIELD_NOT_ALLOWED`                                 | A note, photo, `na` or pin the field does not allow.      |
| `FIELD_REQUIRED`, `FIELD_NOTE_REQUIRED`             | Missing at submit.                                        |
| `FIELD_HIDDEN`                                      | A value for a hidden field.                               |
| `FIELD_EXPRESSION`                                  | An expression failed; `params.exprCode` says how.         |
| `BIDI_CONTROL`                                      | A bidirectional override or isolate character.            |
| `ROWS_TOO_MANY`, `ROWS_TOO_FEW`, `ROW_ID_DUPLICATE` | Repeating-section rows.                                   |
| `RULE_FAILED`                                       | A section rule; `message` is the author's bilingual text. |
| `ISSUES_TRUNCATED`                                  | Only the first `limit` problems are listed.               |
| `ANSWERS_TOO_LARGE`                                 | The document is over `maxAnswersBytes`.                   |

## Definition DSL

A definition is one JSON document of at most 256 KiB (design §2.4). `schema` is the DSL
version (`1`). Unknown properties are errors. Defaults (`reportable`, `sensitivity`,
`maxLength`) are applied by readers and are not written into the document.

- **Keys.** Definition key `^[a-z][a-z0-9_.]{0,63}$`. Section, field and option keys
  `^[a-z][a-z0-9_]{0,63}$`, unique across the whole definition because expressions use them bare.
  Reserved: `true false and or not in`, every function name, `__proto__ constructor prototype`.
- **Text.** Every label, title, help and message is `{ "en", "ar" }`, both mandatory, no fallback.
  Plain text with line breaks only, NFC, no bidirectional override or isolate characters.
- **Field types.** `text number date datetime choice check attachment signature location computed info`
  (design §2.4.2). Numbers are decimal strings, dates are `YYYY-MM-DD`.
- **Sections** have optional `visibleWhen`, `rules` (cross-field checks) and `repeat` (one level only).
- **Limits** (design §2.7) are product defaults, overridable through `parseFormLimits` at start-up.

### Lint codes

Every code is stable and has a test that triggers it (`test/lint.cases*.ts`, and a test that
fails when a code has no case). The API reports them under `FORM_DEFINITION_INVALID`.
Issues carry `code`, `path` (into the document), an English `message` for logs, and `params` for the
builder's bilingual text.

| Group             | Codes                                                                                                                                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema and limits | `FORM_SCHEMA_INVALID`, `FORM_SCHEMA_VERSION_UNSUPPORTED`, `FORM_LIMIT_EXCEEDED`, `FORM_UNKNOWN_PROPERTY`                                                                                                                                                         |
| Text              | `FORM_TEXT_BLANK`, `FORM_BIDI_CONTROL`, `FORM_TEXT_NOT_NFC`, `FORM_TEXT_CONTROL_CHARACTER`, `FORM_TEXT_MALFORMED`                                                                                                                                                |
| Keys and lineage  | `FORM_KEY_DUPLICATE`, `FORM_KEY_RESERVED`, `FORM_OPTION_KEY_DUPLICATE`, `FORM_LINEAGE_TYPE_CHANGED`, `FORM_LINEAGE_OPTION_REMOVED`, `FORM_LINEAGE_KEY_MISMATCH`                                                                                                  |
| Expressions       | `FORM_EXPRESSION_INVALID` (with `params.exprCode`), `FORM_EXPRESSION_NOT_BOOLEAN`, `FORM_COMPUTED_TYPE_MISMATCH`, `FORM_COMPUTED_CYCLE`, `FORM_EXPRESSION_READS_SIGNATURE`                                                                                       |
| Wiring            | `FORM_BIND_HOST_UNKNOWN`, `FORM_AUDIENCE_PARTY_UNKNOWN`, `FORM_FACT_UNKNOWN`, `FORM_FACT_TYPE`, `FORM_FACT_MISMATCH`, `FORM_FACT_DUPLICATE`, `FORM_SIGNER_PERMISSION_UNKNOWN`, `FORM_WORKFLOW_TEMPLATE_UNKNOWN`                                                  |
| Fields            | `FORM_SIGNATURE_TYPED_REQUIRED`, `FORM_SENSITIVITY_NOT_ALLOWED`, `FORM_COMPUTED_DISABLED`, `FORM_PRIMARY_LOCATION_MULTIPLE`, `FORM_GEOTAG_REQUIRES_IMAGE`, `FORM_REQUIRED_CONFLICT`, `FORM_UNIT_UNKNOWN`, `FORM_BOUNDS_INVALID`, `FORM_REPEAT_ROW_LABEL_UNKNOWN` |
| Commercial scope  | `FORM_MONEY_UNIT`, `FORM_MONEY_NAMED_FIELD`                                                                                                                                                                                                                      |

## Expression language

One pure expression, used for `visibleWhen`, `requiredWhen`, section `rules` and `computed.expr`. It
is not a scripting language: no functions, variables, loops, member access, indexing, assignment,
templates, regular expressions, exponent or global names.

### Grammar

```text
expr     := or
or       := and ( ("||" | "or") and )*
and      := eq ( ("&&" | "and") eq )*
eq       := rel ( ("==" | "!=") rel )*
rel      := add ( ("<" | "<=" | ">" | ">=" | "in") add )*
add      := mul ( ("+" | "-") mul )*
mul      := unary ( ("*" | "/" | "%") unary )*
unary    := ("!" | "not" | "-") unary | primary
primary  := number | 'string' | true | false | list | call | ref | "(" expr ")"
list     := "[" ( expr ( "," expr )* )? "]"
call     := name "(" ( expr ( "," expr )* )? ")"
ref      := fieldkey | repeatkey "." fieldkey        (one projection level)
```

All binary operators are left-associative. Tokens: numbers `[0-9]+(\.[0-9]+)?` (at most 15 integer and
6 decimal digits, no exponent), strings in single quotes with the escapes `\'`, `\\` and `\n`
(no control characters, lone surrogates, bidirectional controls or non-NFC text), identifiers
`[A-Za-z_][A-Za-z0-9_]*`. Any other character is `EXPR_SYNTAX`.

### Values and semantics

- Values are finite numbers, strings, booleans, lists of those, and `null` (unanswered). A **civil date** is a
  `YYYY-MM-DD` string; a text literal of that shape is accepted where a date is expected.
- **Null.** Arithmetic on `null` gives `null`. Comparisons with `null` are false, including `!=`. `&&`, `||` and `!`
  treat `null` as false. A wrong operand type is still an error beside a `null`.
- **Fails closed.** `x / 0` and `x % 0` give `null`, never `Infinity`. A type mismatch is `EXPR_TYPE`. A result
  that is not finite is `EXPR_RANGE`. `true || bad` and `if(true, 1, bad)` never evaluate `bad`.
- **Numbers** are IEEE doubles. `round` works on the binary double, half away from zero, so `round(1.005, 2)` is `1`.
  Exact decimals are R2 (FQ-6). `-0` is normalised to `0`.
- **`==`, `<`** need both sides of one type (number, text or date). `in` needs a list on the right.
- **`+`** adds numbers or joins text.

### Functions (a closed whitelist)

| Function                                     | Result                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------- |
| `abs(x)`, `min(a, b, ...)`, `max(a, b, ...)` | Arithmetic. `null` in, `null` out. `min()` is `EXPR_ARITY`.                 |
| `round(x, digits)`                           | `digits` is a whole number 0 to 6, else `EXPR_RANGE`.                       |
| `sum(list)`, `avg(list)`, `count(list)`      | Over answered elements. `sum([])` is 0, `avg([])` is `null`.                |
| `count_where(field_or_list, value)`          | Elements equal to `value`. A single value counts 1 or 0.                    |
| `is_answered(x)`                             | Not `null`, and for a list at least one answered element.                   |
| `coalesce(a, b, ...)`, `if(cond, a, b)`      | First answered value. `if` evaluates only the chosen branch.                |
| `len(x)`, `contains(text, part)`             | Code points of text or length of a list. Plain substring, not a pattern.    |
| `date_diff_days(a, b)`, `add_days(date, n)`  | Days from `b` to `a`. `add_days` stays within years 0001 to 9999. No clock. |

### Budgets

Product defaults, overridable through `parseExprLimits` (which validates at start-up). Each has its own code and is an
error, never a truncation.

| Budget                                             | Default                                    | Code               |
| -------------------------------------------------- | ------------------------------------------ | ------------------ |
| Expression length                                  | 500 characters (configurable up to 10,000) | `EXPR_TOO_LONG`    |
| AST nodes                                          | 200                                        | `EXPR_TOO_COMPLEX` |
| Nesting depth (parser recursion and finished tree) | 16 (configurable up to 64)                 | `EXPR_TOO_DEEP`    |
| Interpreter steps per evaluation                   | 10,000                                     | `EXPR_BUDGET`      |
| List literal or projection length                  | 1,000                                      | `EXPR_BUDGET`      |
| String produced                                    | 1,000 characters                           | `EXPR_BUDGET`      |
| Steps per resolve pass (`createStepMeter`)         | 1,000,000                                  | `EXPR_BUDGET`      |

Overrides above the caps (64 deep, 10,000 characters) throw at configuration time, so a mistake cannot turn
tenant input into a stack overflow.

**Long chains count as nesting.** Operators are left-associative, so `a + b + c + ...` builds a tree as deep as it
has operands, and 17 operands exceed the default depth of 16 (`EXPR_TOO_DEEP`). The same goes for
`x == 'a' or x == 'b' or ...`. Write the membership as `x in ['a', 'b', ...]` (a list is one level deep), or split the
expression across computed fields. The error message says so, and carries `params.hint = 'flat_chain_use_in_list'`
for the builder.

### Error codes

`EXPR_SYNTAX`, `EXPR_TOO_LONG`, `EXPR_TOO_COMPLEX`, `EXPR_TOO_DEEP`, `EXPR_BUDGET`, `EXPR_UNKNOWN_REF`,
`EXPR_UNKNOWN_FN`, `EXPR_ARITY`, `EXPR_TYPE`, `EXPR_RANGE`, `EXPR_CYCLE`. `ExprError` carries `code`,
`position` (UTF-16 offset) and `params`; the English `message` is for logs. The builder renders the code in both
languages.

### API

| Export                                            | Purpose                                                                                       |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `parse(source, limits?)`                          | Source to a frozen `ParsedExpr`. Checks length, syntax, node count and depth.                 |
| `checkExpr(expr, scope)`                          | Static type check against an `ExprScope` (field types, repeating sections). Returns the type. |
| `evaluate(expr, env, { limits?, meter? })`        | Value of the expression. `env` is a `Map` of field key (or `section.field`) to value.         |
| `evaluateCondition(...)`                          | For `visibleWhen` and `requiredWhen`: `null` is false, a non-boolean is an error.             |
| `collectRefs(expr)`, `orderByDependencies(graph)` | The fields an expression reads, and a deterministic order or cycle for computed fields.       |
| `createStepMeter(limit?)`                         | Shared ceiling across the evaluations of one resolve pass.                                    |

## Security model

The claim: no input can run host code, reach a host object, or consume unbounded resources (design §2.5.7).

1. **No code generation.** No `eval`, `new Function`, `vm`, dynamic `import()` or `require`. ESLint (`no-eval`,
   `no-new-func`, `no-implied-eval`, restricted imports and syntax) and `test/source-scan.test.ts` enforce it. The
   scan test also forbids a clock, randomness and prototype walks in the shipped source.
2. **Only primitives.** The only values are numbers, strings, booleans and lists of those. Values read from the
   environment are checked on every lookup.
3. **Name lookup never touches a JavaScript object.** Fields come from a `Map`. Functions come from a frozen,
   null-prototype table read with `Object.hasOwn`. `constructor`, `__proto__` and `toString` are ordinary unknown names.
4. **The grammar has no member access.** `a.constructor.constructor('return process')()` cannot be parsed.
5. **Bounded.** Length, nodes, depth, steps, list and string size, and a per-pass ceiling. A short-circuited branch
   is not charged.
6. **Deterministic.** No clock, locale or environment. The conformance vectors pin the semantics.

Tests: the conformance vectors, a hostile corpus with a canary planted on `Object.prototype`, 60,000 fuzz inputs with
fixed seeds (never a host error, never a hang), a determinism property, a boundary test at every budget, and a
performance test against the 5 ms p95 budget for a 500-field form.

## Local checks

```sh
pnpm --filter @pm/forms lint
pnpm --filter @pm/forms typecheck
pnpm --filter @pm/forms test      # vitest with coverage thresholds
pnpm --filter @pm/forms build
```

Debugging a rejected definition: `lintDefinition(json, options).issues` lists every problem with its `path` into the
document. Debugging an expression: `parse` and `checkExpr` throw an `ExprError` whose `position` points into the text.
