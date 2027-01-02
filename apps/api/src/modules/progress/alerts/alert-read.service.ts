import type { ProgressAlert, ProgressAlertList } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MilestoneRepository } from '../milestones/milestone.repository.js';
import type { ProgressReadRepository } from '../progress-read.repository.js';
import type { LeafVisibility } from '../progress.resource.js';
import { leafIdsOf } from './alert-readers.js';
import { alertVisibility, mayViewMilestones } from './alert-visibility.js';
import type { AlertRepository, AlertRow } from './alert.repository.js';

const MAX_ALERTS = 500;
const RANK = { missed: 0, at_risk: 1, watch: 2 } as const;

export interface AlertReadDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly reads: ProgressReadRepository;
  readonly alerts: AlertRepository;
  readonly milestones: MilestoneRepository;
  readonly mainContractors: (
    tx: TenantTransaction,
    projectId: string,
  ) => Promise<readonly string[]>;
}

interface Named {
  readonly code: string | null;
  readonly name: string | null;
  readonly nameAr: string | null;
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
      const mainContractors = await this.deps.mainContractors(tx, projectId);
      const viewer = {
        principal,
        mayViewLeaf: mayView,
        mayViewMilestones: mayViewMilestones(principal, projectId, mainContractors),
      };
      const maySee = alertVisibility(viewer, names.leafIds);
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

  /** Which nodes are activities, and what the subjects are called. No figure is worked out. */
  private async subjects(tx: TenantTransaction, projectId: string) {
    const nodes = await this.deps.reads.nodes(tx, projectId);
    const milestones = await this.deps.milestones.list(tx, projectId);
    return {
      leafIds: leafIdsOf(nodes),
      leaves: new Map(
        nodes.map((node) => [node.id, { code: node.code, name: node.name, nameAr: node.nameAr }]),
      ),
      milestones: new Map(
        milestones.map((item) => [
          item.id,
          { code: item.code, name: item.nameEn, nameAr: item.nameAr },
        ]),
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
    subjectNameAr: subject?.nameAr ?? null,
    responsibleOrgId: alert.responsibleOrgId,
    responsibleOrgName:
      alert.responsibleOrgId === null ? null : (organisations.get(alert.responsibleOrgId) ?? null),
    raisedAt: alert.raisedAt.toISOString(),
    facts: { ...alert.facts },
  };
}
