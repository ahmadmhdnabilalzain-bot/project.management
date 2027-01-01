/** The alerts' content port for notifications: an alert is shown to whoever could read it now. */
import type { Principal } from '@pm/policy';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { MilestoneRepository } from '../milestones/milestone.repository.js';
import { ProgressReadRepository } from '../progress-read.repository.js';
import { visibleLeavesOf } from '../progress.resource.js';
import { progressLeavesLoader } from '../progress.scope-loader.js';
import { ProgressRepository } from '../progress.repository.js';
import { alertVisibility } from './alert-visibility.js';
import { AlertRepository, type AlertRow } from './alert.repository.js';

const LABEL = { en: 'Delay alert', ar: 'تنبيه تأخير' } as const;
const PROJECT_NAME = { en: 'The whole project', ar: 'المشروع بأكمله' } as const;

interface Project {
  readonly name: string;
  readonly code: string | null;
}

interface Shown {
  readonly code: string;
  readonly name: string;
}

/** What a person may see of the alerts of one project, by the same rule as the list. */
export function alertReaderOf(database: ScopedDatabase) {
  const repository = new ProgressRepository();
  const reads = new ProgressReadRepository();
  const loadLeaves = progressLeavesLoader(database, repository, reads);

  return async (principal: Principal, projectId: string) => {
    const scope = await loadLeaves(principal, projectId);
    if (!scope.participates) return () => false;
    const mayViewLeaf = visibleLeavesOf(principal, projectId, scope.leaves);
    const leafIds = await database.withScope(
      { tenantId: principal.tenantId, projectId },
      async (tx) => leafIdsOf(await reads.nodes(tx, projectId)),
    );
    return alertVisibility(mayViewLeaf, leafIds);
  };
}

function leafIdsOf(nodes: readonly { id: string; parentId: string | null }[]): string[] {
  const parents = new Set(nodes.map((node) => node.parentId));
  return nodes.filter((node) => node.parentId !== null && !parents.has(node.id)).map((n) => n.id);
}

export function describeProgressAlerts(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);
  const alerts = new AlertRepository();
  const milestones = new MilestoneRepository();
  const reads = new ProgressReadRepository();
  const readerOf = alertReaderOf(database);

  const subjects = async (tx: TenantTransaction, projectId: string) =>
    new Map<string, Shown>([
      ...(await reads.nodes(tx, projectId)).map(
        (node) => [node.id, { code: node.code, name: node.name }] as const,
      ),
      ...(await milestones.list(tx, projectId)).map(
        (item) => [item.id, { code: item.code, name: item.nameEn }] as const,
      ),
    ]);

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const shown = new Map<string, RecordPresentation>();
    const asked = new Map<string, string[]>();
    for (const { id, projectId } of refs) {
      if (projectId) asked.set(projectId, [...(asked.get(projectId) ?? []), id]);
    }
    const present = (
      alert: AlertRow,
      projectId: string,
      project: Project,
      subject: Shown | undefined,
    ): RecordPresentation => ({
      typeLabel: LABEL[locale],
      reference: subject?.code ?? project.code ?? project.name,
      projectName: project.name,
      title: subject?.name ?? PROJECT_NAME[locale],
      status: alert.severity,
      dueDate: alert.facts.plannedDate ?? null,
      deepLink: `/projects/${projectId}/progress`,
    });
    // In turn: each project is read in its own scope.
    for (const [projectId, ids] of asked) {
      const seat = await database.withTenant(tenantId, (tx) =>
        seatOf(tx, { tenantId, userId, projectId }),
      );
      if (seat?.principal.orgId !== organisationId) continue;
      const maySee = await readerOf(seat.principal, projectId);
      await database.withScope(seat.scope, async (tx) => {
        const visible = (await alerts.findMany(tx, ids)).filter(maySee);
        const project = await alerts.project(tx, projectId);
        if (visible.length === 0 || project === null) return;
        const named = await subjects(tx, projectId);
        for (const alert of visible) {
          shown.set(alert.id, present(alert, projectId, project, named.get(alert.subjectId)));
        }
      });
    }
    return shown;
  };
}
