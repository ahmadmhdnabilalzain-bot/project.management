import type { ProgressAlert, ProgressAlertList } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MilestoneRepository } from '../milestones/milestone.repository.js';
import type { ProgressReadRepository } from '../progress-read.repository.js';
import type { LeafVisibility } from '../progress.resource.js';
import { alertVisibility } from './alert-visibility.js';
import type { AlertRepository, AlertRow } from './alert.repository.js';
import { loadProjectFacts } from './project-facts.js';

const MAX_ALERTS = 500;
const RANK = { missed: 0, at_risk: 1, watch: 2 } as const;

export interface AlertReadDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly reads: ProgressReadRepository;
  readonly alerts: AlertRepository;
  readonly milestones: MilestoneRepository;
  readonly clock: Clock;
}

interface Named {
  readonly code: string | null;
  readonly name: string | null;
}

/** `GET .../progress/alerts`: the open alerts, filtered leaf by leaf (design §4.3, A2). */
export class AlertReadService {
  constructor(private readonly deps: AlertReadDependencies) {}

  async list(
    principal: Principal,
    projectId: string,
    mayView: LeafVisibility,
  ): Promise<ProgressAlertList> {
    const where = { tenantId: principal.tenantId, projectId };
    return this.deps.database.withScope(where, async (tx) => {
      const names = await this.subjects(tx, projectId);
      const maySee = alertVisibility(mayView, [...names.leaves.keys()]);
      const visible = (await this.deps.alerts.open(tx, projectId)).filter(maySee);
      const sorted = visible.toSorted((a, b) => RANK[a.severity] - RANK[b.severity]);
      const shown = sorted.slice(0, MAX_ALERTS);
      const organisations = await this.deps.alerts.organisationNames(tx, [
        ...new Set(shown.flatMap((alert) => alert.responsibleOrgId ?? [])),
      ]);
      return {
        data: shown.map((alert) =>
          toAlert(
            alert,
            names.leaves.get(alert.subjectId) ?? names.milestones.get(alert.subjectId),
            organisations,
          ),
        ),
        truncated: sorted.length > shown.length,
      };
    });
  }

  private async subjects(tx: TenantTransaction, projectId: string) {
    const today = dubaiDateOf(this.deps.clock.now());
    const { leaves } = await loadProjectFacts(tx, this.deps.reads, projectId, today);
    const milestones = await this.deps.milestones.list(tx, projectId);
    return {
      leaves,
      milestones: new Map(
        milestones.map((item) => [item.id, { code: item.code, name: item.nameEn }]),
      ),
    };
  }
}

function toAlert(
  alert: AlertRow,
  subject: Named | undefined,
  organisations: ReadonlyMap<string, string>,
): ProgressAlert {
  return {
    id: alert.id,
    ruleKey: alert.ruleKey,
    severity: alert.severity,
    subjectType: alert.subjectType,
    subjectId: alert.subjectId,
    subjectCode: subject?.code ?? null,
    subjectName: subject?.name ?? null,
    responsibleOrgId: alert.responsibleOrgId,
    responsibleOrgName:
      alert.responsibleOrgId === null ? null : (organisations.get(alert.responsibleOrgId) ?? null),
    raisedAt: alert.raisedAt.toISOString(),
    facts: { ...alert.facts },
  };
}
