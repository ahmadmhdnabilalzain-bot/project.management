import type { z } from 'zod';
import {
  COMMERCIAL_AUDIENCE,
  COMMERCIAL_FORBIDDEN_BY_WIDGET,
  COMMERCIAL_FORBIDDEN_PARTIES,
  type CommercialAudience,
} from './commercial-audience.js';
import { DASHBOARD_PARTY_TYPES } from './parties.js';
import { type FieldAnnotation, readAnnotation } from './sensitivity.js';
import {
  FRESHNESS_FOR_DATA_CLASS,
  type WidgetDefinition,
  widgetIdSchema,
  widgetTitleSchema,
} from './widget-definition.js';

/**
 * The catalogue lint (dashboards design §2.1 and §10.1 S0). Pure: it takes definitions and
 * the permission catalogue and returns every violation, so a failure names each problem at once.
 * The registry runs it at start-up and throws when it finds any.
 */

export const LINT_CODES = [
  'WIDGET_ID_INVALID',
  'WIDGET_ID_DUPLICATE',
  'WIDGET_TITLE_INVALID',
  'PERMISSION_UNKNOWN',
  'PERMISSION_DUPLICATE',
  'REQUIRES_EMPTY',
  'FRESHNESS_MISMATCH',
  'CON_READ_MODEL_FORBIDDEN',
  'PARAMS_NOT_STRICT',
  'RESULT_NOT_STRICT',
  'RESULT_UNSUPPORTED_SCHEMA',
  'RESULT_FIELD_UNANNOTATED',
  'RESULT_SENSITIVITY_FORBIDDEN',
  'RESULT_UNSCOPED_TOTAL',
  'RESULT_COMMERCIAL_FIELD',
  'COMMERCIAL_AUDIENCE_MISSING',
  'COMMERCIAL_AUDIENCE_UNEXPECTED',
  'COMMERCIAL_PARTY_UNKNOWN',
  'COMMERCIAL_PARTY_FORBIDDEN',
] as const;
export type LintCode = (typeof LINT_CODES)[number];

export interface LintViolation {
  readonly code: LintCode;
  readonly widgetId: string;
  /** Dotted path of the result or params field, when the violation is about one. */
  readonly path?: string;
  readonly message: string;
}

export interface LintOptions {
  /** Every `resource:action` string in the spec 01 catalogue (`PERMISSIONS` of `@pm/policy`). */
  readonly permissions: ReadonlySet<string>;
  /** Defaults to `COMMERCIAL_AUDIENCE`. A test injects a mutated one. */
  readonly commercialAudience?: CommercialAudience;
}

/** Splits a camelCase, snake_case or kebab name into lower-case segments: `grandTotal` gives grand, total. */
function nameSegments(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/u)
    .filter((segment) => segment !== '')
    .map((segment) => segment.toLowerCase());
}

/**
 * `total*` (design §2.1), also glued to a widening word with no case or separator to split on
 * (`grandtotal`). `subtotal` stays allowed, and so do `totalizer` (a meter) and `totality`.
 */
const TOTAL_SEGMENT = /^(grand|overall|project|running)?total(?!i[sz]er|ity)/u;

/** A total segment, a leading `all` segment, or a `denominator` segment needs a `scoped` annotation (design §2.1). */
const isUnscopedTotalName = (name: string): boolean => {
  const segments = nameSegments(name);
  return (
    segments.some((segment) => TOTAL_SEGMENT.test(segment)) ||
    segments[0] === 'all' ||
    segments.includes('denominator')
  );
};

/** Whole segments that carry money, rates or price-derived values, so `generatedAt` and `corporate` pass. */
const COMMERCIAL_SEGMENTS: ReadonlySet<string> = new Set([
  'amount',
  'amounts',
  'price',
  'prices',
  'rate',
  'rates',
  'minor',
  'currency',
  'cost',
  'costs',
  'margin',
  'margins',
  'valuation',
  'valuations',
  'money',
]);
const isCommercialName = (name: string): boolean =>
  nameSegments(name).some((segment) => COMMERCIAL_SEGMENTS.has(segment));
/** The one flag WSH and GRT rows may carry about cost (RULINGS R7). */
const ALLOWED_COST_FLAG = 'hasCost';

interface Def {
  readonly type: string;
  readonly shape?: Readonly<Record<string, z.ZodType>>;
  readonly element?: z.ZodType;
  readonly innerType?: z.ZodType;
  readonly options?: readonly z.ZodType[];
  readonly catchall?: z.ZodType;
}

const defOf = (schema: z.ZodType): Def => (schema as unknown as { _zod: { def: Def } })._zod.def;

const WRAPPER_TYPES = new Set([
  'optional',
  'nullable',
  'readonly',
  'default',
  'prefault',
  'nonoptional',
]);
const LEAF_TYPES = new Set([
  'string',
  'number',
  'int',
  'boolean',
  'bigint',
  'date',
  'enum',
  'literal',
  'null',
]);

function isStrictObject(def: Def): boolean {
  return def.catchall !== undefined && defOf(def.catchall).type === 'never';
}

interface Context {
  readonly widget: WidgetDefinition;
  readonly violations: LintViolation[];
}

function report(ctx: Context, code: LintCode, message: string, path?: string): void {
  ctx.violations.push({
    code,
    widgetId: ctx.widget.id,
    message,
    ...(path === undefined ? {} : { path }),
  });
}

function checkLeaf(
  ctx: Context,
  schema: z.ZodType,
  path: string,
  name: string,
  inherited: FieldAnnotation | undefined,
): void {
  const annotation = readAnnotation(schema) ?? inherited;
  if (annotation === undefined) {
    report(ctx, 'RESULT_FIELD_UNANNOTATED', `Field ${path} has no sensitivity annotation.`, path);
  }
  // The name rules run even when the annotation is missing: an unannotated total is both.
  if (isUnscopedTotalName(name) && annotation?.scoped !== true) {
    report(ctx, 'RESULT_UNSCOPED_TOTAL', `Field ${path} looks like an unscoped total.`, path);
  }
  const isCon = ctx.widget.scopeClass === 'CON';
  if (annotation?.sensitivity === 'S2' && !isCon) {
    report(ctx, 'RESULT_SENSITIVITY_FORBIDDEN', `Field ${path} is S2 on a non-CON widget.`, path);
  }
  if (!isCon && name !== ALLOWED_COST_FLAG && isCommercialName(name)) {
    report(
      ctx,
      'RESULT_COMMERCIAL_FIELD',
      `Field ${path} looks commercial on a non-CON widget.`,
      path,
    );
  }
}

function walkResult(
  ctx: Context,
  schema: z.ZodType,
  path: string,
  name: string,
  inherited?: FieldAnnotation,
): void {
  const def = defOf(schema);
  if (WRAPPER_TYPES.has(def.type) && def.innerType !== undefined) {
    // Always descend into the inner schema, so structure and leaf type are checked. An annotation
    // on the wrapper is handed down and applies to the leaf it wraps.
    walkResult(ctx, def.innerType, path, name, readAnnotation(schema) ?? inherited);
    return;
  }
  switch (def.type) {
    case 'object': {
      if (!isStrictObject(def)) {
        report(ctx, 'RESULT_NOT_STRICT', `Object ${path || '(root)'} is not strict.`, path);
      }
      for (const [key, child] of Object.entries(def.shape ?? {})) {
        walkResult(ctx, child, path === '' ? key : `${path}.${key}`, key);
      }
      return;
    }
    case 'array':
      if (def.element !== undefined) walkResult(ctx, def.element, `${path}[]`, name);
      return;
    case 'union':
      for (const option of def.options ?? []) walkResult(ctx, option, path, name);
      return;
    default:
      if (LEAF_TYPES.has(def.type)) {
        checkLeaf(ctx, schema, path, name, inherited);
        return;
      }
      // Fail closed: a construct the walker cannot read could hide an unannotated field.
      report(
        ctx,
        'RESULT_UNSUPPORTED_SCHEMA',
        `Schema type "${def.type}" at ${path} is not allowed.`,
        path,
      );
  }
}

function checkParams(ctx: Context): void {
  const def = defOf(ctx.widget.paramsSchema);
  if (def.type !== 'object' || !isStrictObject(def)) {
    report(
      ctx,
      'PARAMS_NOT_STRICT',
      'paramsSchema must be a strict object (allow-listed parameters only).',
    );
  }
}

function checkRequires(ctx: Context, options: LintOptions): void {
  const { allOf, anyOf = [] } = ctx.widget.requires;
  const all = [...allOf, ...anyOf];
  if (all.length === 0) report(ctx, 'REQUIRES_EMPTY', 'A widget needs at least one permission.');
  const seen = new Set<string>();
  for (const permission of all) {
    if (!options.permissions.has(permission)) {
      report(ctx, 'PERMISSION_UNKNOWN', `Permission "${permission}" is not in the catalogue.`);
    }
    if (seen.has(permission)) {
      report(ctx, 'PERMISSION_DUPLICATE', `Permission "${permission}" is listed twice.`);
    }
    seen.add(permission);
  }
}

function checkCommercial(ctx: Context, audience: CommercialAudience): void {
  const { id, scopeClass } = ctx.widget;
  const parties = audience[id];
  if (scopeClass !== 'CON') {
    if (parties !== undefined) {
      report(
        ctx,
        'COMMERCIAL_AUDIENCE_UNEXPECTED',
        'A non-CON widget has a commercial audience entry.',
      );
    }
    return;
  }
  if (parties === undefined) {
    report(ctx, 'COMMERCIAL_AUDIENCE_MISSING', 'A CON widget needs a commercial audience entry.');
    return;
  }
  const known = new Set<string>(DASHBOARD_PARTY_TYPES);
  const forbidden = new Set<string>([
    ...COMMERCIAL_FORBIDDEN_PARTIES,
    ...(COMMERCIAL_FORBIDDEN_BY_WIDGET[id] ?? []),
  ]);
  for (const party of parties) {
    if (!known.has(party)) {
      report(ctx, 'COMMERCIAL_PARTY_UNKNOWN', `Party "${party}" is not in the party catalogue.`);
    } else if (forbidden.has(party)) {
      report(
        ctx,
        'COMMERCIAL_PARTY_FORBIDDEN',
        `Party "${party}" may not see commercial widget ${id}.`,
      );
    }
  }
}

function lintWidget(widget: WidgetDefinition, options: LintOptions, out: LintViolation[]): void {
  const ctx: Context = { widget, violations: out };
  if (!widgetIdSchema.safeParse(widget.id).success) {
    report(ctx, 'WIDGET_ID_INVALID', `"${widget.id}" is not a valid widget id.`);
  }
  if (!widgetTitleSchema.safeParse(widget.title).success) {
    report(ctx, 'WIDGET_TITLE_INVALID', 'The widget needs a non-empty en and ar title.');
  }
  if (widget.freshness !== FRESHNESS_FOR_DATA_CLASS[widget.dataClass]) {
    report(
      ctx,
      'FRESHNESS_MISMATCH',
      `Data class ${widget.dataClass} implies ${FRESHNESS_FOR_DATA_CLASS[widget.dataClass]} freshness.`,
    );
  }
  if (widget.scopeClass === 'CON' && widget.dataClass === 'R') {
    report(ctx, 'CON_READ_MODEL_FORBIDDEN', 'CON money has no read model (design §3.4).');
  }
  checkRequires(ctx, options);
  checkParams(ctx);
  walkResult(ctx, widget.resultSchema, '', '');
  checkCommercial(ctx, options.commercialAudience ?? COMMERCIAL_AUDIENCE);
}

export function lintWidgetCatalogue(
  definitions: readonly WidgetDefinition[],
  options: LintOptions,
): LintViolation[] {
  const violations: LintViolation[] = [];
  const ids = new Set<string>();
  for (const widget of definitions) {
    if (ids.has(widget.id)) {
      violations.push({
        code: 'WIDGET_ID_DUPLICATE',
        widgetId: widget.id,
        message: `Widget id ${widget.id} is registered twice.`,
      });
      continue;
    }
    ids.add(widget.id);
    lintWidget(widget, options, violations);
  }
  return violations;
}
