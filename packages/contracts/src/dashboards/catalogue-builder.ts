import { resultSchemaFor } from './result-shapes.js';
import {
  type A8Mode,
  type DataClass,
  defineWidget,
  FRESHNESS_FOR_DATA_CLASS,
  type Release,
  type WidgetClass,
  type WidgetDefinition,
  type WidgetId,
  type WidgetProviderRef,
  type WidgetRequires,
  type WidgetScopeClass,
  type WidgetTitle,
  widgetParamsSchema,
} from './widget-definition.js';

export function widget(
  id: WidgetId,
  widgetClass: WidgetClass,
  dataClass: DataClass,
  scopeClass: WidgetScopeClass,
  a8: A8Mode,
  availableFrom: Release,
  requires: WidgetRequires,
  provider: WidgetProviderRef,
  title: WidgetTitle,
): WidgetDefinition {
  return defineWidget<unknown, unknown>({
    id,
    version: 1,
    class: widgetClass,
    dataClass,
    requires,
    paramsSchema: widgetParamsSchema,
    resultSchema: resultSchemaFor(widgetClass, scopeClass),
    freshness: FRESHNESS_FOR_DATA_CLASS[dataClass],
    provider,
    scopeClass,
    a8,
    availableFrom,
    title,
  });
}
