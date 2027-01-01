import {
  ALERT_WIDGET_LIMIT,
  PROBLEM_CODES,
  type AlertsWidget,
  type HandoverWidget,
} from '@pm/contracts';
import { decide, type Principal, type ResourceContext } from '@pm/policy';
import type { Database } from '../../platform/database/database.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { WidgetProvider, WidgetRequest } from '../dashboards/widget-provider.js';
import type { AlertReadService } from './alerts/alert-read.service.js';
import type { MilestoneService } from './milestones/milestone.service.js';
import { planResourceOf, type PlanPartiesLoader } from './plan.resource.js';
import type { ProgressReadService } from './progress-read.service.js';
import { anyLeafResource, visibleLeavesOf, type LeavesLoader } from './progress.resource.js';

export interface ProgressWidgetDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly overview: Pick<ProgressReadService, 'overview'>;
  readonly milestones: Pick<MilestoneService, 'list'>;
  readonly alerts: Pick<AlertReadService, 'list'>;
  readonly leaves: LeavesLoader;
  readonly parties: PlanPartiesLoader;
}

const notFound = () => new DomainError(PROBLEM_CODES.notFound, 404, 'Not found.');

/** Refuses as the route guard does: a hidden record is not found, a visible one is forbidden. */
function assertMayView(principal: Principal, resource: ResourceContext): void {
  const { effect, visibility } = decide({ principal, permission: 'progress:view', resource });
  if (effect === 'allow') return;
  if (visibility === 'hidden') throw notFound();
  throw new DomainError(PROBLEM_CODES.forbidden, 403, 'Not allowed.');
}

/**
 * W36 and W37. A widget opens on a permission held anywhere on the project, so each source asks
 * again the question its own route asks, about the records it reads.
 */
export function progressWidgets(deps: ProgressWidgetDependencies): readonly WidgetProvider[] {
  const leavesOf = async ({ principal, projectId }: WidgetRequest) => {
    const { participates, leaves } = await deps.leaves(principal, projectId);
    if (!participates) throw notFound();
    return leaves;
  };

  /** The milestones are the main contractor's records: asked like `GET .../milestones`. */
  const maySeeMilestones = async (principal: Principal, projectId: string): Promise<boolean> => {
    const parties = await deps.parties(principal.tenantId, projectId, principal.orgId);
    const [first] = parties.mainContractors;
    if (first === undefined) return false;
    const owner = parties.mainContractors.includes(principal.orgId) ? principal.orgId : first;
    const resource = planResourceOf(principal.tenantId, projectId, owner, 'milestone');
    return decide({ principal, permission: 'milestone:view', resource }).effect === 'allow';
  };

  const handover: WidgetProvider = {
    widgetId: 'W36',
    accepts: [],
    async read(request): Promise<HandoverWidget> {
      const { principal, projectId } = request;
      await leavesOf(request);
      // The figures are of the whole project, so a role limited to a trade or area is refused.
      assertMayView(principal, { tenantId: principal.tenantId, projectId });
      const figures = await deps.overview.overview(principal, projectId, undefined);
      const mayCount = await maySeeMilestones(principal, projectId);
      const list = mayCount
        ? await deps.database.withScope({ tenantId: principal.tenantId, projectId }, (tx) =>
            deps.milestones.list(tx, projectId),
          )
        : null;
      const countdown = list?.handover ?? null;
      return {
        today: figures.asOf,
        band: figures.band,
        adherenceBp: figures.adherenceBp,
        handover: countdown && {
          plannedDate: countdown.plannedDate,
          forecastDate: countdown.forecastDate,
          calendarDays: countdown.calendarDays,
          workingDays: countdown.workingDays,
          certifiedDate: countdown.certifiedDate,
        },
        handoverHidden: !mayCount,
      };
    },
  };

  const alerts: WidgetProvider = {
    widgetId: 'W37',
    accepts: [],
    async read(request): Promise<AlertsWidget> {
      const { principal, projectId } = request;
      const leaves = await leavesOf(request);
      assertMayView(principal, anyLeafResource(principal, projectId, leaves));
      const visible = visibleLeavesOf(principal, projectId, leaves);
      const { data, truncated } = await deps.alerts.list(principal, projectId, visible);
      return {
        items: data.slice(0, ALERT_WIDGET_LIMIT).map((alert) => ({
          id: alert.id,
          ruleKey: alert.ruleKey,
          severity: alert.severity,
          subjectCode: alert.subjectCode,
          subjectName: alert.subjectName,
          company: alert.responsibleOrgName,
          ...alert.facts,
        })),
        hasMore: truncated || data.length > ALERT_WIDGET_LIMIT,
      };
    },
  };

  return [handover, alerts];
}
