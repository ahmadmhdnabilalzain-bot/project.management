import {
  type AddDsrBlockerLinkRequest,
  DSR_BLOCKER_LINK_LIMITS,
  type UpdateDsrBlockerLinkRequest,
} from '@pm/contracts';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import {
  assertRoom,
  type Found,
  SectionCommandBase,
  type SectionTarget,
} from './report-section.base.js';
import { ReportForbiddenError, ReportNotFoundError } from './report.errors.js';
import type { BlockerLinkRow, ReportFamily } from './report.repository.js';

const refused = (path: string, message: string): RequestValidationError =>
  new RequestValidationError([{ path, message }]);

/** The blockers met that day: the links of a company's section (design 03 section 2.9). */
export class ReportBlockerLinkService extends SectionCommandBase {
  async add(
    target: SectionTarget,
    { clientId, ...request }: AddDsrBlockerLinkRequest,
  ): Promise<{ created: boolean; family: ReportFamily }> {
    let created = true;
    const family = await this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const { section } = found;
      if (clientId !== undefined) {
        const before = await this.reports.blockerLinkByClientId(tx, section.id, clientId);
        if (before !== undefined) {
          created = false;
          return undefined;
        }
      }
      const held = found.family.blockerLinks;
      assertRoom('body', held.length, DSR_BLOCKER_LINK_LIMITS.perReport, 'links');
      const { userId: createdBy } = target.principal;
      const { tenantId, projectId, id: sectionId, ownerOrgId } = section;
      this.assertMayWrite(target, found, { ownerOrgId, createdBy });
      // One answer for a blocker that is not there and one the writer may not see.
      const reader = { principal: target.principal, projectId };
      const { blockerId, role } = request;
      const seen = await this.reports.seenBlockers(tx, reader, [{ blockerId }]);
      if (!seen.has(blockerId)) throw refused('body.blockerId', 'not a blocker you can see');
      const twice = held.some(
        (one) => one.sectionId === sectionId && one.blockerId === blockerId && one.role === role,
      );
      if (twice) throw refused('body.blockerId', 'the section links this blocker already');
      await this.reports.insertBlockerLink(tx, {
        ...request,
        clientId: clientId ?? null,
        tenantId,
        projectId,
        sectionId,
        ownerOrgId,
        createdBy,
      });
      return 'daily_report.blocker_link_add';
    });
    return { created, family };
  }

  update(
    target: SectionTarget,
    linkId: string,
    expectedRowVersion: number,
    request: UpdateDsrBlockerLinkRequest,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      this.held(target, found, linkId, expectedRowVersion);
      await this.reports.updateBlockerLink(tx, linkId, {
        ...request,
        updatedBy: target.principal.userId,
      });
      return 'daily_report.blocker_link_update';
    });
  }

  remove(target: SectionTarget, linkId: string, expected: number): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      this.held(target, found, linkId, expected);
      await this.reports.updateBlockerLink(tx, linkId, {
        deletedAt: new Date(),
        updatedBy: target.principal.userId,
      });
      return 'daily_report.blocker_link_remove';
    });
  }

  /** The caller's own link, one they may change, on the version read. */
  private held(
    target: SectionTarget,
    found: Found,
    linkId: string,
    expected: number,
  ): BlockerLinkRow {
    const row = found.family.blockerLinks.find(
      (one) => one.id === linkId && one.sectionId === found.section.id,
    );
    if (row === undefined) throw new ReportNotFoundError();
    this.assertMayWrite(target, found, row);
    this.assertVersion(expected, row.rowVersion);
    return row;
  }

  /** A link names no place, so only the authorship limit of the writer counts. */
  private assertMayWrite(
    { principal, projectId }: SectionTarget,
    { open }: Found,
    entry: { ownerOrgId: string; createdBy: string | null },
  ): void {
    const placed = { ...entry, locationId: null };
    if (!this.mayOnPlacedEntry(principal, projectId, open, placed, new Map())) {
      throw new ReportForbiddenError();
    }
  }
}
