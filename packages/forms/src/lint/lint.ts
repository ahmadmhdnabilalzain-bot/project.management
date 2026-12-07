import type { z } from 'zod';
import {
  definitionSchemaFor,
  FORM_DSL_SCHEMA_VERSION,
  type FormDefinition,
} from '../dsl/definition.js';
import { DEFAULT_FORM_LIMITS } from '../dsl/limits.js';
import { FORM_DEFINITION_INVALID, LINT_CODES, type LintCode } from './codes.js';
import { commercialRule } from './rule-commercial.js';
import { expressionRule } from './rule-expressions.js';
import { fieldRule } from './rule-fields.js';
import { keyRule } from './rule-keys.js';
import { lineageRule } from './rule-lineage.js';
import { wiringRule } from './rule-wiring.js';
import { collectSites } from './sites.js';
import {
  issue,
  type LintIssue,
  type LintOptions,
  type LintResult,
  type LintRule,
} from './types.js';

/** Run in this order, so the report is stable. Each rule is independent of the others. */
const RULES: readonly LintRule[] = [
  keyRule,
  lineageRule,
  fieldRule,
  expressionRule,
  wiringRule,
  commercialRule,
];

const SCHEMA_CODES: ReadonlySet<string> = new Set(Object.values(LINT_CODES));

/**
 * Publish-time lint (design §2.6). Parses `input` against the DSL schema within the limits,
 * and when it parses runs every rule and reports all problems at once, each with a path and
 * a stable code. Pure: the same input and options give the same issues in the same order.
 */
export function lintDefinition(input: unknown, options: LintOptions): LintResult {
  const limits = options.limits ?? DEFAULT_FORM_LIMITS;
  const early = precheck(input, limits.maxDocumentBytes);
  if (early !== undefined) return { ok: false, issues: [early] };

  const parsed = definitionSchemaFor(limits).safeParse(input);
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map(fromZodIssue) };

  const definition: FormDefinition = parsed.data;
  const sites = collectSites(definition);
  if (sites.length > limits.maxFields) {
    return {
      ok: false,
      issues: [
        issue(
          LINT_CODES.limitExceeded,
          ['sections'],
          `A definition has at most ${String(limits.maxFields)} fields, this one has ${String(sites.length)}`,
          {
            limit: limits.maxFields,
            actual: sites.length,
          },
        ),
      ],
    };
  }
  const issues = RULES.flatMap((rule) => rule({ definition, options, sites }));
  return issues.length === 0 ? { ok: true, definition, issues: [] } : { ok: false, issues };
}

/** Thrown by `assertDefinition`. The API maps it to a 422 problem with the issues attached. */
export class FormDefinitionError extends Error {
  readonly code = FORM_DEFINITION_INVALID;
  readonly issues: readonly LintIssue[];

  constructor(issues: readonly LintIssue[]) {
    super(`Form definition is invalid: ${issues.map((found) => found.code).join(', ')}`);
    this.name = 'FormDefinitionError';
    this.issues = issues;
  }
}

/** The definition when it lints clean, otherwise a `FormDefinitionError`. */
export function assertDefinition(input: unknown, options: LintOptions): FormDefinition {
  const result = lintDefinition(input, options);
  if (!result.ok) throw new FormDefinitionError(result.issues);
  return result.definition;
}

/** Cheap checks before Zod: the schema version, and the document size (design §2.4, §2.7). */
function precheck(input: unknown, maxDocumentBytes: number): LintIssue | undefined {
  if (
    typeof input === 'object' &&
    input !== null &&
    'schema' in input &&
    input.schema !== FORM_DSL_SCHEMA_VERSION
  ) {
    return issue(
      LINT_CODES.schemaVersionUnsupported,
      ['schema'],
      `Unsupported DSL schema version; this engine reads ${String(FORM_DSL_SCHEMA_VERSION)}`,
      {
        supported: FORM_DSL_SCHEMA_VERSION,
      },
    );
  }
  let json: unknown;
  try {
    // At runtime this is `undefined` for undefined, functions and symbols, which the types do not say.
    json = JSON.stringify(input);
  } catch {
    return issue(
      LINT_CODES.schemaInvalid,
      [],
      'The definition is not JSON data (cyclic or unsupported value)',
    );
  }
  if (typeof json !== 'string')
    return issue(LINT_CODES.schemaInvalid, [], 'The definition is not JSON data');
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > maxDocumentBytes) {
    return issue(
      LINT_CODES.limitExceeded,
      [],
      `The definition is ${String(bytes)} bytes, the limit is ${String(maxDocumentBytes)}`,
      {
        limit: maxDocumentBytes,
        actual: bytes,
      },
    );
  }
  return undefined;
}

function fromZodIssue(found: z.core.$ZodIssue): LintIssue {
  const path = found.path.map((part) => (typeof part === 'number' ? part : String(part)));
  if (found.code === 'custom') {
    const formCode = (found.params as { formCode?: unknown } | undefined)?.formCode;
    const code =
      typeof formCode === 'string' && SCHEMA_CODES.has(formCode)
        ? (formCode as LintCode)
        : LINT_CODES.schemaInvalid;
    const limit = (found.params as { limit?: unknown } | undefined)?.limit;
    return issue(code, path, found.message, typeof limit === 'number' ? { limit } : {});
  }
  if (found.code === 'too_big') {
    return issue(LINT_CODES.limitExceeded, path, found.message, { limit: Number(found.maximum) });
  }
  if (found.code === 'unrecognized_keys') {
    return issue(LINT_CODES.unknownProperty, path, found.message, { keys: found.keys.join(',') });
  }
  return issue(LINT_CODES.schemaInvalid, path, found.message, { zodCode: found.code });
}
