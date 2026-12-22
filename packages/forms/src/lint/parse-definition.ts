import type { z } from 'zod';
import {
  definitionSchemaFor,
  FORM_DSL_SCHEMA_VERSION,
  type FormDefinition,
} from '../dsl/definition.js';
import type { FormLimits } from '../dsl/limits.js';
import { LINT_CODES, type LintCode } from './codes.js';
import { collectSites } from './sites.js';
import { issue, type FieldSite, type LintIssue } from './types.js';

const SCHEMA_CODES: ReadonlySet<string> = new Set(Object.values(LINT_CODES));

export type ParsedDefinition =
  | { readonly ok: true; readonly definition: FormDefinition; readonly sites: readonly FieldSite[] }
  | { readonly ok: false; readonly issues: readonly LintIssue[] };

/** The edge: size, schema version, DSL schema and field count. Both the lint and compile start here. */
export function parseDefinition(input: unknown, limits: FormLimits): ParsedDefinition {
  const early = precheck(input, limits.maxDocumentBytes);
  if (early !== undefined) return { ok: false, issues: [early] };

  // `jitless`: Zod must never build code from a tenant's definition (design §2.5.7).
  const parsed = definitionSchemaFor(limits).safeParse(input, { jitless: true });
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map(fromZodIssue) };

  const sites = collectSites(parsed.data);
  if (sites.length <= limits.maxFields) return { ok: true, definition: parsed.data, sites };
  return {
    ok: false,
    issues: [
      issue(
        LINT_CODES.limitExceeded,
        ['sections'],
        `A definition has at most ${String(limits.maxFields)} fields, this one has ${String(sites.length)}`,
        { limit: limits.maxFields, actual: sites.length },
      ),
    ],
  };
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
