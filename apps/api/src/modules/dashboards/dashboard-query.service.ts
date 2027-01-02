import {
  type DashboardWidget,
  type DefaultDashboard,
  type ModuleSwitches,
  PROBLEM_CODES,
  WIDGET_CATALOGUE,
  createWidgetRegistry,
  DASHBOARD_TEMPLATES,
  type WidgetData,
  type WidgetDataQuery,
  type WidgetDefinition,
  type WidgetParams,
  type WidgetRegistry,
} from '@pm/contracts';
import { PERMISSIONS } from '@pm/policy';
import type { RequestPrincipal } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { mayOpen, viewerOn } from './widget-access.js';
import type { WidgetProvider } from './widget-provider.js';

export interface DashboardQueryDependencies {
  readonly providers: readonly WidgetProvider[];
  readonly switches: ModuleSwitches;
  readonly logger: EventLogger;
  readonly clock: { readonly now: () => Date };
  /** The catalogue. A test passes its own. */
  readonly definitions?: readonly WidgetDefinition[];
}

const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
const refused = (detail: string): DomainError =>
  new DomainError(PROBLEM_CODES.validationFailed, 400, detail);

/** Who asks: the seat as the policy sees it, and its participation on the project. */
export interface WidgetCaller {
  readonly principal: RequestPrincipal;
  readonly participantId: string | undefined;
}

/**
 * The one way a widget gets data (dashboards design §3.2). It decides what exists for the caller,
 * asks the owning module's source under the caller's seat, and lets nothing leave that the
 * widget's strict result schema does not name.
 */
export class DashboardQueryService {
  private readonly registry: WidgetRegistry;
  private readonly providers = new Map<string, WidgetProvider>();

  constructor(private readonly deps: DashboardQueryDependencies) {
    this.registry = createWidgetRegistry(deps.definitions ?? WIDGET_CATALOGUE, {
      permissions: new Set(PERMISSIONS),
    });
    for (const provider of deps.providers) {
      const { widgetId } = provider;
      // A wiring fault stops start-up: a source nobody can reach, or two that disagree.
      if (!this.registry.get(widgetId)) throw new Error(`No widget ${widgetId} in the catalogue.`);
      if (this.providers.has(widgetId)) throw new Error(`Widget ${widgetId} has two sources.`);
      this.providers.set(widgetId, provider);
    }
  }

  dashboard(principal: RequestPrincipal, projectId: string): DefaultDashboard {
    const viewer = viewerOn(principal, projectId);
    // The template orders and narrows. It never shows what the caller's rights would not.
    const templates: Readonly<Record<string, readonly string[] | undefined>> = DASHBOARD_TEMPLATES;
    const widgets = (templates[principal.partyTypeId ?? ''] ?? [])
      .flatMap((id) => this.registry.get(id) ?? [])
      .filter((widget) => mayOpen(widget, viewer, this.deps.switches))
      .filter((widget) => this.admitted(widget.id, principal, projectId))
      .map(({ id, version, class: widgetClass, title }): DashboardWidget => ({
        id,
        version,
        class: widgetClass,
        title,
        status: this.providers.has(id) ? 'ready' : 'not_built',
      }));
    return { widgets };
  }

  async widget(
    { principal, participantId }: WidgetCaller,
    projectId: string,
    widgetId: string,
    query: WidgetDataQuery,
  ): Promise<WidgetData> {
    const viewer = viewerOn(principal, projectId);
    const definition = this.registry.get(widgetId);
    // One answer for an unknown widget and for one that is not the caller's (D-04).
    if (!definition || !mayOpen(definition, viewer, this.deps.switches)) throw notFound();
    if (!this.admitted(definition.id, principal, projectId)) throw notFound();
    const identity = { widgetId: definition.id, widgetVersion: definition.version };
    const provider = this.providers.get(definition.id);
    if (!provider) return { ...identity, status: 'not_built' };

    const { language, ...filters } = query;
    const params = this.paramsFor(definition, provider, filters);
    const started = this.deps.clock.now();
    const found = await provider.read({
      principal,
      projectId,
      ...(participantId === undefined ? {} : { participantId }),
      permissions: viewer.permissions,
      params,
      language,
    });
    const data = this.checked(definition, found);
    const computedAt = this.deps.clock.now();
    const durationMs = computedAt.getTime() - started.getTime();
    this.deps.logger.info(
      { widgetId: definition.id, projectId, userId: principal.userId, durationMs },
      'Widget read',
    );
    return {
      ...identity,
      status: 'ready',
      data,
      meta: { source: 'live', computedAt: computedAt.toISOString(), durationMs },
    };
  }

  private admitted(widgetId: string, principal: RequestPrincipal, projectId: string): boolean {
    return this.providers.get(widgetId)?.admits?.(principal, projectId) ?? true;
  }

  private paramsFor(
    definition: WidgetDefinition,
    provider: WidgetProvider,
    filters: Omit<WidgetDataQuery, 'language'>,
  ): WidgetParams {
    const unusable = Object.keys(filters).filter(
      (key) => !provider.accepts.includes(key as keyof WidgetParams),
    );
    if (unusable.length > 0) throw refused(`This widget has no filter "${unusable.join(', ')}".`);
    const parsed = definition.paramsSchema.safeParse(filters);
    if (!parsed.success) throw refused(parsed.error.issues.map((i) => i.message).join(' '));
    return parsed.data as WidgetParams;
  }

  /** Fails closed: a field the schema does not name never reaches a screen. */
  private checked(definition: WidgetDefinition, found: unknown): Record<string, unknown> {
    const parsed = definition.resultSchema.safeParse(found);
    if (parsed.success) return parsed.data as Record<string, unknown>;
    // Paths and codes only: a value could quote a record.
    this.deps.logger.error(
      {
        code: 'WIDGET_RESULT_INVALID',
        widgetId: definition.id,
        issues: parsed.error.issues.map(({ path, code }) => `${path.join('.')}:${code}`),
      },
      'Widget source answered outside its shape',
    );
    throw new Error(`Widget ${definition.id} answered outside its shape.`);
  }
}
