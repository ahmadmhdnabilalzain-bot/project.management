import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { WIDGET_CLASSES, widgetIdSchema, widgetTitleSchema } from './widget-definition.js';

/**
 * The dashboard of the signed-in person on one project (dashboards design §3.2 and §7.2).
 * `ready` has a source and answers with data; `not_built` says so and carries no number.
 */
export const WIDGET_SOURCE_STATUSES = ['ready', 'not_built'] as const;

export const dashboardWidgetSchema = z.strictObject({
  id: widgetIdSchema,
  version: z.number().int().positive(),
  class: z.enum(WIDGET_CLASSES),
  title: widgetTitleSchema,
  status: z.enum(WIDGET_SOURCE_STATUSES),
});
export type DashboardWidget = z.infer<typeof dashboardWidgetSchema>;

export const defaultDashboardSchema = z.strictObject({
  /** Only the widgets the caller may open, in the order to show them. */
  widgets: z.array(dashboardWidgetSchema),
});
export type DefaultDashboard = z.infer<typeof defaultDashboardSchema>;

/**
 * The query of one widget. Which filters a widget can apply is its own matter: one it cannot is
 * refused, never ignored.
 */
export const widgetDataQuerySchema = z.strictObject({
  language: z.enum(['en', 'ar']).optional(),
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
  locationNodeId: z.uuid().optional(),
});
export type WidgetDataQuery = z.infer<typeof widgetDataQuerySchema>;

/** Diagnostic only, no business data: what support reads when a number looks wrong (§3.6). */
export const widgetMetaSchema = z.strictObject({
  source: z.literal('live'),
  computedAt: z.iso.datetime(),
  durationMs: z.number().int().nonnegative(),
});

const widgetIdentity = { widgetId: widgetIdSchema, widgetVersion: z.number().int().positive() };

export const widgetDataSchema = z.discriminatedUnion('status', [
  z.strictObject({
    ...widgetIdentity,
    status: z.literal('ready'),
    /** The shape of the widget's `resultSchema`, checked by the API before it is sent. */
    data: z.record(z.string(), z.unknown()),
    meta: widgetMetaSchema,
  }),
  z.strictObject({ ...widgetIdentity, status: z.literal('not_built') }),
]);
export type WidgetData = z.infer<typeof widgetDataSchema>;

// No return annotation: it would widen the schema, and a caller of the route would get `unknown`.
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the widget does not exist for the caller.'),
};
const tags = ['dashboards'];
const BASE = '/v1/projects/{projectId}';

export const getDefaultDashboardRoute = defineRoute({
  operationId: 'getDefaultDashboard',
  method: 'get',
  path: `${BASE}/dashboards/default`,
  summary: 'The widgets the caller may open on this project, and which of them are built',
  tags,
  responses: {
    200: { description: 'The dashboard.', schema: defaultDashboardSchema },
    ...readProblems,
  },
});

export const getWidgetDataRoute = defineRoute({
  operationId: 'getWidgetData',
  method: 'get',
  path: `${BASE}/widgets/{widgetId}/data`,
  summary: "One widget's data under the caller's own rights",
  tags,
  responses: {
    200: { description: 'The data, or that no source is built yet.', schema: widgetDataSchema },
    400: problem('`VALIDATION_FAILED`, also for a filter this widget cannot apply.'),
    ...readProblems,
  },
});
