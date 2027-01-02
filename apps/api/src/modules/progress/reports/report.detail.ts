/** One report as its route answers it, for the route and the export alike (ADR-0017 D4). */
import type { ProgressReportDetail } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import { ProgressCommandError } from '../progress.errors.js';
import { missingFields, profileOf } from './report.profiles.js';
import type { ProgressReportRepository } from './report.repository.js';

export async function reportDetail(
  deps: {
    readonly database: Pick<Database, 'withScope'>;
    readonly reports: Pick<ProgressReportRepository, 'find'>;
  },
  tenantId: string,
  projectId: string,
  reportId: string,
): Promise<ProgressReportDetail> {
  const found = await deps.database.withScope({ tenantId, projectId }, (tx) =>
    deps.reports.find(tx, projectId, reportId),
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
