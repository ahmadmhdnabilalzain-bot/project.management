import type { FormDefinition, FormField, FormSection } from '../dsl/definition.js';
import type { FormLimits } from '../dsl/limits.js';
import type { ExprLimits } from '../expr/index.js';
import type { LintCode } from './codes.js';

/** One problem in a definition, located by a path into the document. */
export interface LintIssue {
  readonly code: LintCode;
  /** Path into the definition document, for example `['sections', 1, 'fields', 0, 'unit']`. */
  readonly path: readonly (string | number)[];
  /** English, for logs and tests. The builder renders `code` and `params` in both languages. */
  readonly message: string;
  /** Values the bilingual message needs. No answer data. */
  readonly params: Readonly<Record<string, string | number | boolean>>;
}

/**
 * What the definition must be checked against but this package does not own (design §2.6
 * items 5, 6, 8 and 10): the unit catalogue, the permission catalogue of spec 01 §3.3, the
 * templates registered with the engine, host record types and party types.
 */
export interface LintCatalogue {
  readonly units: ReadonlySet<string>;
  /** Units of the money family. A `none` form may not use them. Normally a subset of `units`. */
  readonly moneyUnits: ReadonlySet<string>;
  readonly permissions: ReadonlySet<string>;
  readonly workflowTemplateKeys: ReadonlySet<string>;
  readonly hostTypes: ReadonlySet<string>;
  readonly partyTypes: ReadonlySet<string>;
  /** Hosts that hold each answer as a row, with the key prefix kept for their lists. */
  readonly checklistHosts?: ReadonlyMap<string, string>;
}

export interface LintOptions {
  readonly catalogue: LintCatalogue;
  /**
   * Whether `computed` fields may be published. There is no default: whether R1 ships them is
   * the leader's decision (design §1.2, FQ-1), so the caller states it explicitly.
   */
  readonly computedFieldsEnabled: boolean;
  /**
   * False where the caller has no contract-class storage yet, so a `contract` form is refused
   * (ruling R9). Defaults to true.
   */
  readonly contractFormsAllowed?: boolean;
  readonly limits?: FormLimits;
  readonly exprLimits?: ExprLimits;
  /** Every earlier published version of this definition, retired ones included (§2.4.1). */
  readonly earlierVersions?: readonly FormDefinition[];
}

export type LintResult =
  | { readonly ok: true; readonly definition: FormDefinition; readonly issues: readonly [] }
  | { readonly ok: false; readonly issues: readonly LintIssue[] };

/** A field with its place in the document. */
export interface FieldSite {
  readonly section: FormSection;
  readonly sectionIndex: number;
  readonly field: FormField;
  readonly fieldIndex: number;
  readonly path: readonly (string | number)[];
}

/** What every rule gets. Rules never mutate it. */
export interface RuleContext {
  readonly definition: FormDefinition;
  readonly options: LintOptions;
  readonly sites: readonly FieldSite[];
}

export type LintRule = (context: RuleContext) => readonly LintIssue[];

export function issue(
  code: LintCode,
  path: readonly (string | number)[],
  message: string,
  params: LintIssue['params'] = {},
): LintIssue {
  return { code, path, message, params };
}
