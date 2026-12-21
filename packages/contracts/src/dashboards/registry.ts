import { lintWidgetCatalogue, type LintOptions, type LintViolation } from './lint.js';
import type { WidgetDefinition, WidgetId } from './widget-definition.js';

/** Thrown at start-up when the catalogue is invalid. `violations` lists every problem. */
export class WidgetRegistryError extends Error {
  readonly code = 'WIDGET_REGISTRY_INVALID';
  readonly violations: readonly LintViolation[];

  constructor(violations: readonly LintViolation[]) {
    const lines = violations.map(
      (violation) =>
        `${violation.code} ${violation.widgetId}${violation.path === undefined ? '' : ` ${violation.path}`}: ${violation.message}`,
    );
    super(`The widget catalogue is invalid (${String(violations.length)}):\n${lines.join('\n')}`);
    this.name = 'WidgetRegistryError';
    this.violations = violations;
  }
}

export interface WidgetRegistry {
  readonly size: number;
  /** `undefined` for an unknown id. The route answers 404 for both unknown and hidden ids. */
  get(id: string): WidgetDefinition | undefined;
  list(): readonly WidgetDefinition[];
}

/** Validates and freezes the catalogue. Fails fast on any violation (design §2.1). */
export function createWidgetRegistry(
  definitions: readonly WidgetDefinition[],
  options: LintOptions,
): WidgetRegistry {
  const violations = lintWidgetCatalogue(definitions, options);
  if (violations.length > 0) throw new WidgetRegistryError(violations);

  const byId = new Map<WidgetId, WidgetDefinition>(
    definitions.map((widget) => [widget.id, widget]),
  );
  const ordered = Object.freeze([...definitions]);
  return {
    size: byId.size,
    get: (id) => byId.get(id),
    list: () => ordered,
  };
}
