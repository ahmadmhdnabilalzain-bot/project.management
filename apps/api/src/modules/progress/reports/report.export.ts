/**
 * A frozen report as a file: the route's own reading, behind the right to see the report and the
 * separate right to take a copy of it (ADR-0017 D7).
 */
import { PROBLEM_CODES } from '@pm/contracts';
import { decide, type DecideOptions, type Permission } from '@pm/policy';
import { z } from 'zod';
import { readProjectStage } from '../../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../../platform/authz/stage-check.js';
import type { Database } from '../../../platform/database/database.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { ExportDataset, ExportFilters, ExportSeat } from '../../exports/index.js';
import { reportDetail } from './report.detail.js';
import { progressReportTable } from './report.export-table.js';
import { ProgressReportRepository } from './report.repository.js';
import { reportOf } from './report.resource.js';

const filtersSchema = z.strictObject({ reportId: z.uuid() });

interface Logger {
  info(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

function filtersOf(filters: ExportFilters): z.infer<typeof filtersSchema> {
  const parsed = filtersSchema.safeParse(filters);
  if (!parsed.success) {
    throw new DomainError(PROBLEM_CODES.validationFailed, 422, 'An export holds one report.');
  }
  return parsed.data;
}

export function progressReportExport(deps: {
  readonly database: Pick<Database, 'withScope'>;
  readonly policy: DecideOptions;
  readonly logger: Logger;
}): ExportDataset {
  const reading = { database: deps.database, reports: new ProgressReportRepository() };

  async function require(seat: ExportSeat, permission: Permission): Promise<void> {
    const { principal, projectId } = seat;
    const resource = await reportOf(principal, projectId);
    if (resource === undefined) {
      throw new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
    }
    const allowed = decide({ principal, permission, resource, options: deps.policy });
    if (allowed.effect !== 'allow') {
      deps.logger.info(
        { principalId: principal.userId, permission, resourceType: resource.resourceType },
        'Authorization decision: deny',
      );
      throw new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to do this.');
    }
    await assertStageAllows({
      principalId: principal.userId,
      permission,
      resource,
      readStage: (id) =>
        deps.database.withScope(seat.scope, (tx) =>
          readProjectStage(tx, { tenantId: principal.tenantId, projectId: id }),
        ),
      logger: deps.logger,
    });
  }

  async function authorise(seat: ExportSeat): Promise<void> {
    await require(seat, 'progress_report:view');
    await require(seat, 'progress_report:export');
  }

  return {
    id: 'progress-report',
    module: 'progress',
    formats: ['xlsx'],
    checkFilters: (filters) => void filtersOf(filters),
    authorise,
    read: async (seat, { filters, locale }) => {
      await authorise(seat);
      const { reportId } = filtersOf(filters);
      const report = await reportDetail(reading, seat.principal.tenantId, seat.projectId, reportId);
      return { table: progressReportTable(report, locale), truncated: false };
    },
  };
}
