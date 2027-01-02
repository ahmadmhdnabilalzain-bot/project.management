import type { SubmittalFileRole } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  confirmDrawingConversion,
  readDrawingConversion,
} from '../../../platform/documents/jobs/request-drawing-conversion.js';
import { conversionNotReady } from '../register/drawing.errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RetiredObjects, UncheckedObject } from '../../attachments/retired-objects.js';
import { FILE_ROLES_OF_KIND } from './domain/submittal-requirements.js';
import type { DraftTarget, SubmittalDraftService } from './submittal-draft.service.js';
import {
  badReference,
  notFound,
  SUBMITTAL_ERROR_REASONS,
  SubmittalError,
} from './submittal.errors.js';
import { revisionUploads, type SubmittalFileRepository } from './submittal-file.repository.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';

export interface FileTarget extends DraftTarget {
  readonly attachmentId: string;
}

/** What each uploaded file of a draft is. Uploading is the attachment module's. */
export class SubmittalFileService {
  constructor(
    private readonly drafts: Pick<SubmittalDraftService, 'changeDraft'>,
    private readonly files: SubmittalFileRepository,
    private readonly objects: Pick<RetiredObjects, 'discard'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
  ) {}

  /** The company that uploaded the drawing file says it compared the PDF with it. */
  async confirmDrawing(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    target: FileTarget,
  ): Promise<Submittal> {
    return this.drafts.changeDraft(caller, projectId, access, target, async (tx, draft) => {
      // Row security lets the uploading company alone record the comparison, so a file of a
      // company that left cannot be compared: the holder uploads the drawing again.
      const upload = await this.uploadOnDraft(tx, draft, target.attachmentId);
      if (upload?.uploadedOrgId !== draft.ownerOrgId) throw notFound();
      const named = draft.files.find((file) => file.attachmentId === target.attachmentId);
      const job =
        named?.role === 'primary' && named.drawing !== undefined
          ? await readDrawingConversion(tx, target.attachmentId)
          : undefined;
      if (job?.status !== 'succeeded') throw conversionNotReady();
      if (job.confirmedAt !== null) return;
      await confirmDrawingConversion(tx, job.jobId, caller.userId);
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'submittal.conversion_confirmed',
        recordType: SUBMITTAL_RECORD_TYPE,
        recordId: draft.id,
        after: { attachmentId: target.attachmentId, pdfId: job.resultAttachmentId ?? '' },
      });
    });
  }

  async setFile(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    target: FileTarget,
    role: SubmittalFileRole,
  ): Promise<Submittal> {
    return this.drafts.changeDraft(caller, projectId, access, target, async (tx, draft) => {
      if (!FILE_ROLES_OF_KIND[draft.kind].includes(role)) {
        throw new SubmittalError(
          SUBMITTAL_ERROR_REASONS.referenceInvalid,
          `This kind of submittal has no file of role "${role}".`,
        );
      }
      if ((await this.uploadOnDraft(tx, draft, target.attachmentId)) === undefined) {
        throw badReference('file');
      }
      await this.files.setFile(tx, {
        tenantId: caller.tenantId,
        projectId,
        revisionId: draft.revisionId,
        userId: caller.userId,
        attachmentId: target.attachmentId,
        role,
      });
    });
  }

  /**
   * Takes a file off the draft for good, whether or not it has a role: the role goes, and an
   * upload of the holder is retired with its copy. An upload kept without a role would hold up
   * the submit, and one kept at all could be read by the reviewer through the attachment routes.
   * A file of a company that left cannot be retired: without a name it is set aside, which does
   * both (`domain/draft-files.ts`).
   */
  async removeFile(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    target: FileTarget,
  ): Promise<Submittal> {
    let unchecked: readonly UncheckedObject[] = [];
    const submittal = await this.drafts.changeDraft(
      caller,
      projectId,
      access,
      target,
      async (tx, draft) => {
        const upload = await this.uploadOnDraft(tx, draft, target.attachmentId);
        if (upload === undefined) throw notFound();
        await this.files.removeFile(tx, draft.revisionId, target.attachmentId);
        if (upload.uploadedOrgId === draft.ownerOrgId) {
          unchecked = await this.files.retireUpload(tx, target.attachmentId);
        }
      },
    );
    await this.objects.discard(unchecked);
    return submittal;
  }

  /** The upload, when the draft counts it: not deleted, and not set aside. */
  private async uploadOnDraft(tx: TenantTransaction, draft: Submittal, attachmentId: string) {
    const revision = { id: draft.revisionId, ownerOrgId: draft.ownerOrgId };
    const uploads = await revisionUploads(tx, revision);
    return uploads.find((upload) => upload.id === attachmentId && upload.onRevision);
  }
}
