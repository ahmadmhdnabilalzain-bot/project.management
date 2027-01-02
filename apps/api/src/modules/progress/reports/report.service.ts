import { sql } from 'drizzle-orm';
import {
  type FreezeProgress,
  type FrozenReports,
  MAX_PROGRESS_REPORTS,
  type ProgressReport,
  type ProgressReportDetail,
  type ProgressReportList,
  type ProgressSnapshot,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/index.js';
import type { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { NumberingService } from '../../../platform/numbering/index.js';
import type { MilestoneService } from '../milestones/milestone.service.js';
import type { ProgressReadRepository } from '../progress-read.repository.js';
import type { ProgressReadService } from '../progress-read.service.js';
import { ProgressCommandError } from '../progress.errors.js';
import type { ProgressCaller } from '../progress.service.js';
import type { SeriesReadService } from '../series/series-read.service.js';
import { lockPlan } from '../plan-tree.js';
import { milestonesAt, snapshotNodes, snapshotPoints } from './claim-layer.js';
import { readIdentity } from './report.identity.js';
import { missingFields, profileOf } from './report.profiles.js';
import type { ProgressReportRepository } from './report.repository.js';
import { sealedSnapshot, snapshotHash } from './snapshot.js';

const SERIES = 'PRG';

export interface ProgressReportDependencies {
  readonly database: Pick<Database, 'withScope' | 'withScopeSnapshot'>;
  readonly reports: ProgressReportRepository;
  readonly reads: ProgressReadRepository;
  readonly progress: Pick<ProgressReadService, 'load'>;
  readonly series: Pick<SeriesReadService, 'sealedCurves'>;
  readonly milestones: Pick<MilestoneService, 'sealedAt'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

/**
 * Freezing and reading progress reports (design §5). A freeze is two steps: `gather` reads one
 * state of the database, and `freeze` seals it in the command's own transaction.
 */
export class ProgressReportService {
  constructor(private readonly deps: ProgressReportDependencies) {}

  async gather(
    tenantId: string,
    projectId: string,
    body: FreezeProgress,
  ): Promise<ProgressSnapshot> {
    const today = dubaiDateOf(this.deps.clock.now());
    const { dataDate } = body;
    if (dataDate > today) {
      throw new RequestValidationError([{ path: 'dataDate', message: 'TOO_BIG' }]);
    }
    return this.deps.database.withScopeSnapshot({ tenantId, projectId }, async (tx) => {
      // The first statement fixes the state that is read. The decisions it counts are those up to
      // that day, which may be later than the request's if the wait for a connection was long.
      await tx.execute(sql`select 1`);
      const decidedBy = dubaiDateOf(this.deps.clock.now());
      // Claims dated up to the data date, decided by then: what was recorded by the cut-off.
      const loaded = await this.deps.progress.load(tx, projectId, dataDate, true, decidedBy);
      // Taken after the first read, so nothing this state holds is later than the cut-off.
      const cutoffAt = this.deps.clock.now().toISOString();
      const { view, weightSetVersion, baselineVersion } = loaded;
      if (view === null || weightSetVersion === null) {
        throw new ProgressCommandError(
          'reportNotReady',
          'A report needs a work breakdown with an active weight set.',
        );
      }
      const { rootId, children } = view.tree;
      const scopes = [rootId, ...(children.get(rootId) ?? [])];
      const attributes = await this.deps.reads.leafAttributes(tx, projectId);
      const { curves, certifiedAfterDataDate } = await this.deps.series.sealedCurves(
        tx,
        projectId,
        view.tree,
        scopes,
        dataDate,
      );
      const milestones = await this.deps.milestones.sealedAt(tx, projectId, dataDate);
      return sealedSnapshot({
        projectId,
        dataDate,
        cutoffAt,
        weightSetVersion,
        baselineVersion,
        nodes: snapshotNodes(loaded, attributes),
        points: snapshotPoints(curves),
        sections: {
          milestones: milestonesAt(milestones, dataDate),
          certifiedAfterDataDate,
          identity: await readIdentity(tx, projectId),
        },
      });
    });
  }

  /** One snapshot and one report for each profile (design §5.1). */
  async freeze(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    body: FreezeProgress,
    snapshot: ProgressSnapshot,
  ): Promise<FrozenReports> {
    const { reports } = this.deps;
    // Held to commit, so two freezes cannot both find room under the limit.
    await lockPlan(tx, projectId);
    const total = (await reports.count(tx, projectId)) + body.profileKeys.length;
    if (total > MAX_PROGRESS_REPORTS) {
      throw new RequestValidationError([{ path: 'profileKeys', message: 'TOO_BIG' }]);
    }
    const owner = { tenantId: caller.tenantId, projectId, createdBy: caller.userId };
    const hash = snapshotHash(snapshot);
    const snapshotId = await reports.insertSnapshot(tx, owner, snapshot, hash);
    const data: ProgressReport[] = [];
    for (const profileKey of body.profileKeys) {
      const { formatted: number } = await this.deps.numbering.allocateNumber(tx, {
        projectId,
        series: SERIES,
      });
      const report = {
        number,
        profileKey,
        profileVersion: profileOf(profileKey).version,
        periodStart: body.periodStart,
        periodEnd: body.dataDate,
      };
      const id = await duplicateAsRefusal(() =>
        reports.insertReport(tx, owner, snapshotId, report),
      );
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'progress.report_freeze',
        recordType: 'progress_report',
        recordId: id,
        after: { projectId, ...report, snapshotHash: hash },
      });
      data.push({
        id,
        ...report,
        state: 'Frozen',
        cutoffAt: snapshot.cutoffAt,
        snapshotHash: hash,
        createdBy: caller.userId,
        rowVersion: 1,
      });
    }
    return { data, rowVersion: 1 };
  }

  async list(tenantId: string, projectId: string): Promise<ProgressReportList> {
    return this.deps.database.withScope({ tenantId, projectId }, async (tx) => ({
      data: await this.deps.reports.list(tx, projectId),
    }));
  }

  async get(tenantId: string, projectId: string, reportId: string): Promise<ProgressReportDetail> {
    const found = await this.deps.database.withScope({ tenantId, projectId }, (tx) =>
      this.deps.reports.find(tx, projectId, reportId),
    );
    if (found === null) {
      throw new ProgressCommandError('notFound', 'The report was not found.');
    }
    const { report, snapshot } = found;
    const profile = profileOf(report.profileKey, report.profileVersion);
    return {
      ...report,
      snapshot,
      verificationStatus: profile.verificationStatus,
      missingFields: missingFields(profile, snapshot),
    };
  }
}

async function duplicateAsRefusal<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!isUniqueViolation(error, 'progress_report_period_uq')) throw error;
    throw new ProgressCommandError(
      'reportExists',
      'A report of this profile already covers this period.',
      { cause: error },
    );
  }
}
