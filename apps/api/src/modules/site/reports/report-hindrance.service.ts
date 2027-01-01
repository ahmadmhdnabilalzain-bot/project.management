import {
  type AddDsrHindranceRequest,
  HINDRANCE_LIMITS,
  type UpdateDsrHindranceRequest,
} from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import {
  assertRoom,
  type Found,
  SectionCommandBase,
  type SectionTarget,
} from './report-section.base.js';
import { ReportForbiddenError, ReportNotFoundError } from './report.errors.js';
import type { HindranceRow, ReportFamily } from './report.repository.js';

/** What held up a company's work: the hindrances of its section (design 03 section 3.1). */
export class ReportHindranceService extends SectionCommandBase {
  async add(
    target: SectionTarget,
    request: AddDsrHindranceRequest,
  ): Promise<{ created: boolean; family: ReportFamily }> {
    let created = true;
    const family = await this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const { section } = found;
      const { clientId } = request;
      if (clientId !== undefined) {
        const before = await this.reports.hindranceByClientId(tx, section.id, clientId);
        if (before !== undefined) {
          created = false;
          return undefined;
        }
      }
      const held = found.family.hindrances.length;
      assertRoom('body', held, HINDRANCE_LIMITS.perReport, 'hindrances');
      await this.assertKnown(tx, target.projectId, request);
      const { userId: createdBy } = target.principal;
      const { ownerOrgId } = section;
      const { locationId } = request;
      await this.assertMayWrite(tx, target, found, { ownerOrgId, createdBy, locationId });
      const { tenantId, projectId, id: sectionId } = section;
      await this.reports.insertHindrance(tx, {
        ...toColumns(request),
        clientId: clientId ?? null,
        tenantId,
        projectId,
        sectionId,
        ownerOrgId,
        createdBy,
      });
      return 'daily_report.hindrance_add';
    });
    return { created, family };
  }

  update(
    target: SectionTarget,
    hindranceId: string,
    expectedRowVersion: number,
    request: UpdateDsrHindranceRequest,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const before = await this.held(tx, target, found, hindranceId, expectedRowVersion);
      await this.assertKnown(tx, target.projectId, request);
      // Where it stands and where it would stand are both within the caller's places.
      await this.assertMayWrite(tx, target, found, { ...before, locationId: request.locationId });
      await this.reports.updateHindrance(tx, hindranceId, {
        ...toColumns(request),
        updatedBy: target.principal.userId,
      });
      return 'daily_report.hindrance_update';
    });
  }

  remove(
    target: SectionTarget,
    hindranceId: string,
    expectedRowVersion: number,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      await this.held(tx, target, found, hindranceId, expectedRowVersion);
      await this.reports.updateHindrance(tx, hindranceId, {
        deletedAt: new Date(),
        updatedBy: target.principal.userId,
      });
      return 'daily_report.hindrance_remove';
    });
  }

  /** The caller's own hindrance, one they may change, on the version read. */
  private async held(
    tx: TenantTransaction,
    target: SectionTarget,
    found: Found,
    hindranceId: string,
    expected: number,
  ): Promise<HindranceRow> {
    const row = found.family.hindrances.find(
      (one) => one.id === hindranceId && one.sectionId === found.section.id,
    );
    if (row === undefined) throw new ReportNotFoundError();
    await this.assertMayWrite(tx, target, found, row);
    this.assertVersion(expected, row.rowVersion);
    return row;
  }

  private async assertMayWrite(
    tx: TenantTransaction,
    { principal, projectId }: SectionTarget,
    { open }: Found,
    entry: { ownerOrgId: string; createdBy: string | null; locationId: string | null },
  ): Promise<void> {
    const { locationId } = entry;
    const paths =
      locationId === null
        ? undefined
        : await this.reports.locationPaths(tx, projectId, [locationId]);
    const locationPath = locationId === null ? undefined : paths?.get(locationId);
    if (!this.mayOnEntry(principal, projectId, open, { ...entry, locationPath })) {
      throw new ReportForbiddenError();
    }
  }

  private async assertKnown(
    tx: TenantTransaction,
    projectId: string,
    { locationId, tradeCodes }: UpdateDsrHindranceRequest,
  ): Promise<void> {
    const place = locationId && (await this.reports.location(tx, projectId, locationId));
    if (place === undefined) {
      throw new RequestValidationError([{ path: 'body.locationId', message: 'unknown place' }]);
    }
    if (tradeCodes.length === 0) return;
    const known = await this.reports.tradeCodes(tx);
    if (tradeCodes.some((code) => !known.has(code))) {
      throw new RequestValidationError([{ path: 'body.tradeCodes', message: 'unknown trade' }]);
    }
  }
}

const toColumns = ({ startAt, endAt, ...request }: UpdateDsrHindranceRequest) => {
  const { clientId: _replay, ...columns } = request as AddDsrHindranceRequest;
  return {
    ...columns,
    startAt: new Date(startAt),
    endAt: endAt === null ? null : new Date(endAt),
  };
};
