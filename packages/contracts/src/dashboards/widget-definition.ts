import { z } from 'zod';

/**
 * Widget definition (dashboards design §2.1). A definition lives next to the module
 * that owns the data and is registered at boot. S0 ships definitions only: no data
 * provider exists yet, so `provider` names the port the owning module will implement.
 */

export const WIDGET_CLASSES = ['tile', 'trend', 'table', 'chart', 'list'] as const;
export const widgetClassSchema = z.enum(WIDGET_CLASSES);
export type WidgetClass = z.infer<typeof widgetClassSchema>;

/** L live, R read model, S snapshot (design §3.3). */
export const DATA_CLASSES = ['L', 'R', 'S'] as const;
export const dataClassSchema = z.enum(DATA_CLASSES);
export type DataClass = z.infer<typeof dataClassSchema>;

export const FRESHNESS_CLASSES = ['live', 'near_real_time', 'periodic'] as const;
export const freshnessSchema = z.enum(FRESHNESS_CLASSES);
export type Freshness = z.infer<typeof freshnessSchema>;

/** The freshness class each data class implies (design §4.3 TTL table). */
export const FRESHNESS_FOR_DATA_CLASS: Readonly<Record<DataClass, Freshness>> = {
  L: 'live',
  R: 'near_real_time',
  S: 'periodic',
};

/** What the widget reads (design §3.5). */
export const WIDGET_SCOPE_CLASSES = ['WSH', 'PRV', 'CON', 'USER'] as const;
export const widgetScopeClassSchema = z.enum(WIDGET_SCOPE_CLASSES);
export type WidgetScopeClass = z.infer<typeof widgetScopeClassSchema>;

/** How restricted (A8) records stay out of shared cache entries (design §4.2). */
export const A8_MODES = ['none', 'split', 'per_user'] as const;
export const a8ModeSchema = z.enum(A8_MODES);
export type A8Mode = z.infer<typeof a8ModeSchema>;

export const RELEASES = ['R1', 'R2', 'R3', 'R4'] as const;
export const releaseSchema = z.enum(RELEASES);
export type Release = z.infer<typeof releaseSchema>;

/** A catalogue id: `W` and two digits (design §2.3). Ids are stable and never reused. */
export const widgetIdSchema = z.string().regex(/^W\d{2}$/, 'A widget id is W and two digits.');
export type WidgetId = z.infer<typeof widgetIdSchema>;

/** A spec 01 permission string. Whether it is in the catalogue is a registry check. */
export const permissionStringSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/, 'Use resource:action.');

/**
 * `allOf` must all be held. `anyOf` widgets (W07, W14, W33, W38, W41) render each source
 * section only when the viewer holds that section's permission (design §2.1 rules).
 */
export const widgetRequiresSchema = z.strictObject({
  allOf: z.array(permissionStringSchema).readonly(),
  anyOf: z.array(permissionStringSchema).readonly().optional(),
});
export type WidgetRequires = z.infer<typeof widgetRequiresSchema>;

/**
 * The port the owning module implements. `module` is the owning module and `port` the
 * stats or read port from design §3.3. UNVERIFIED: names the design does not give are
 * proposals, confirmed by the slice that builds the provider.
 */
export const widgetProviderRefSchema = z.strictObject({
  module: z.string().regex(/^[a-z][a-z0-9-]*$/),
  port: z.string().regex(/^[A-Z][A-Za-z0-9]*$/),
});
export type WidgetProviderRef = z.infer<typeof widgetProviderRefSchema>;

export const widgetTitleSchema = z.strictObject({
  en: z.string().trim().min(1),
  ar: z.string().trim().min(1),
});
export type WidgetTitle = z.infer<typeof widgetTitleSchema>;

/**
 * The metadata of a definition. `paramsSchema` and `resultSchema` are Zod schemas, so
 * they are checked structurally by the registry and not by this shape.
 */
export const widgetDefinitionMetaSchema = z.strictObject({
  id: widgetIdSchema,
  /** Bumped on any result-schema change (it is part of the cache key). */
  version: z.number().int().positive(),
  class: widgetClassSchema,
  dataClass: dataClassSchema,
  requires: widgetRequiresSchema,
  freshness: freshnessSchema,
  provider: widgetProviderRefSchema,
  scopeClass: widgetScopeClassSchema,
  a8: a8ModeSchema,
  availableFrom: releaseSchema,
  title: widgetTitleSchema,
});

export interface WidgetDefinition<P = unknown, R = unknown> {
  readonly id: WidgetId;
  readonly version: number;
  readonly class: WidgetClass;
  readonly dataClass: DataClass;
  readonly requires: WidgetRequires;
  /** Allow-listed parameters only (a strict object). */
  readonly paramsSchema: z.ZodType<P>;
  /** Strict, every leaf annotated (see `annotate`). */
  readonly resultSchema: z.ZodType<R>;
  readonly freshness: Freshness;
  readonly provider: WidgetProviderRef;
  readonly scopeClass: WidgetScopeClass;
  readonly a8: A8Mode;
  readonly availableFrom: Release;
  readonly title: WidgetTitle;
}

/** Identity helper: pins the generic parameters and checks the metadata shape. */
export function defineWidget<P, R>(definition: WidgetDefinition<P, R>): WidgetDefinition<P, R> {
  widgetDefinitionMetaSchema.parse({
    id: definition.id,
    version: definition.version,
    class: definition.class,
    dataClass: definition.dataClass,
    requires: definition.requires,
    freshness: definition.freshness,
    provider: definition.provider,
    scopeClass: definition.scopeClass,
    a8: definition.a8,
    availableFrom: definition.availableFrom,
    title: definition.title,
  });
  return definition;
}

/** Date range limit: at most 24 months (design §2.5 hard limits). */
export const MAX_DATE_RANGE_MONTHS = 24;

const MS_PER_DAY = 86_400_000;
const MAX_DATE_RANGE_DAYS = MAX_DATE_RANGE_MONTHS * 31;

/**
 * Parameters shared by every widget in R1: an optional date range and an optional
 * location filter. Nothing else is accepted (strict), so a hidden filter cannot reach a provider.
 */
export const widgetParamsSchema = z
  .strictObject({
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
    locationNodeId: z.uuid().optional(),
  })
  .refine(({ dateFrom, dateTo }) => (dateFrom === undefined) === (dateTo === undefined), {
    error: 'Send both dateFrom and dateTo, or neither.',
  })
  .refine(
    ({ dateFrom, dateTo }) =>
      dateFrom === undefined || dateTo === undefined || Date.parse(dateFrom) <= Date.parse(dateTo),
    { error: 'dateFrom must not be after dateTo.' },
  )
  .refine(
    ({ dateFrom, dateTo }) =>
      dateFrom === undefined ||
      dateTo === undefined ||
      (Date.parse(dateTo) - Date.parse(dateFrom)) / MS_PER_DAY <= MAX_DATE_RANGE_DAYS,
    { error: `The date range is at most ${String(MAX_DATE_RANGE_MONTHS)} months.` },
  );
export type WidgetParams = z.infer<typeof widgetParamsSchema>;
