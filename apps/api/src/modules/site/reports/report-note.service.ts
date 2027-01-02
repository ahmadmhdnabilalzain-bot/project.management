import { type AddDsrNoteRequest, DSR_NOTE_LIMITS, type UpdateDsrNoteRequest } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import {
  assertRoom,
  type Found,
  SectionCommandBase,
  type SectionTarget,
} from './report-section.base.js';
import { ReportForbiddenError, ReportNotFoundError } from './report.errors.js';
import type { NoteRow, ReportFamily } from './report.repository.js';

/** What a company noted that day: the notes of its section (design 03 section 3.1). */
export class ReportNoteService extends SectionCommandBase {
  async add(
    target: SectionTarget,
    { clientId, ...request }: AddDsrNoteRequest,
  ): Promise<{ created: boolean; family: ReportFamily }> {
    let created = true;
    const family = await this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const { section } = found;
      if (clientId !== undefined) {
        const before = await this.reports.noteByClientId(tx, section.id, clientId);
        if (before !== undefined) {
          created = false;
          return undefined;
        }
      }
      assertRoom('body', found.family.notes.length, DSR_NOTE_LIMITS.perReport, 'notes');
      await this.assertKnownPlace(tx, target.projectId, request.locationId);
      const { userId: createdBy } = target.principal;
      const { tenantId, projectId, id: sectionId, ownerOrgId } = section;
      const { locationId } = request;
      await this.assertMayWrite(tx, target, found, { ownerOrgId, createdBy, locationId });
      await this.reports.insertNote(tx, {
        ...request,
        clientId: clientId ?? null,
        tenantId,
        projectId,
        sectionId,
        ownerOrgId,
        createdBy,
      });
      return 'daily_report.note_add';
    });
    return { created, family };
  }

  update(
    target: SectionTarget,
    noteId: string,
    expectedRowVersion: number,
    request: UpdateDsrNoteRequest,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const before = await this.held(tx, target, found, noteId, expectedRowVersion);
      await this.assertKnownPlace(tx, target.projectId, request.locationId);
      // Where it stands and where it would stand are both within the caller's places.
      await this.assertMayWrite(tx, target, found, { ...before, locationId: request.locationId });
      await this.reports.updateNote(tx, noteId, {
        ...request,
        updatedBy: target.principal.userId,
      });
      return 'daily_report.note_update';
    });
  }

  remove(target: SectionTarget, noteId: string, expected: number): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      await this.held(tx, target, found, noteId, expected);
      await this.reports.updateNote(tx, noteId, {
        deletedAt: new Date(),
        updatedBy: target.principal.userId,
      });
      return 'daily_report.note_remove';
    });
  }

  /** The caller's own note, one they may change, on the version read. */
  private async held(
    tx: TenantTransaction,
    target: SectionTarget,
    found: Found,
    noteId: string,
    expected: number,
  ): Promise<NoteRow> {
    const row = found.family.notes.find(
      (one) => one.id === noteId && one.sectionId === found.section.id,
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
    const places = entry.locationId === null ? [] : [entry.locationId];
    const paths = await this.reports.locationPaths(tx, projectId, places);
    if (!this.mayOnPlacedEntry(principal, projectId, open, entry, paths)) {
      throw new ReportForbiddenError();
    }
  }

  private async assertKnownPlace(
    tx: TenantTransaction,
    projectId: string,
    locationId: string | null,
  ): Promise<void> {
    const place = locationId && (await this.reports.location(tx, projectId, locationId));
    if (place === undefined) {
      throw new RequestValidationError([{ path: 'body.locationId', message: 'unknown place' }]);
    }
  }
}
