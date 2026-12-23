import type { SubmittalFileRole } from '@pm/contracts';
import { FILE_ROLES_OF_KIND } from './domain/submittal-requirements.js';
import type { DraftTarget, SubmittalDraftService } from './submittal-draft.service.js';
import {
  badReference,
  notFound,
  SUBMITTAL_ERROR_REASONS,
  SubmittalError,
} from './submittal.errors.js';
import type { SubmittalFileRepository } from './submittal-file.repository.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';

export interface FileTarget extends DraftTarget {
  readonly attachmentId: string;
}

/** What each uploaded file of a draft is. The upload itself is the attachment module's. */
export class SubmittalFileService {
  constructor(
    private readonly drafts: Pick<SubmittalDraftService, 'changeDraft'>,
    private readonly files: SubmittalFileRepository,
  ) {}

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
      const revision = { id: draft.revisionId, ownerOrgId: draft.ownerOrgId };
      if (!(await this.files.isFileOf(tx, revision, target.attachmentId))) {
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

  /** Takes the role off a file of the draft. The upload itself stays. */
  async removeFile(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    target: FileTarget,
  ): Promise<Submittal> {
    return this.drafts.changeDraft(caller, projectId, access, target, async (tx, draft) => {
      if (!(await this.files.removeFile(tx, draft.revisionId, target.attachmentId))) {
        throw notFound();
      }
    });
  }
}
