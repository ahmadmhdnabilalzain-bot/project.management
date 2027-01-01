import { Inject, Injectable } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import { decide, type Permission, requiresParentWriteAction } from '@pm/policy';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { AttachmentRecordClosedError, AttachmentRecordInvalidError } from './attachment.errors.js';
import { AttachableRecordRegistry } from './attachable-record-registry.js';
import type { AttachmentCaller, RecordReference } from './attachment.model.js';
import { AttachmentAccessPolicy } from './attachment.ports.js';

/**
 * Attachments inherit their parent record's permissions (S01 R-17). The module that registered the
 * record type loads the parent's attributes; the policy service decides `attachment:add` or
 * `attachment:view` on them. A type nobody registered, a missing parent and a hidden parent all
 * answer "no", which the service reports as 404 (path ids) or 422 REFERENCE_INVALID (body ids).
 */
@Injectable()
export class ParentRecordAccessPolicy extends AttachmentAccessPolicy {
  constructor(
    @Inject(AttachableRecordRegistry) private readonly registry: AttachableRecordRegistry,
  ) {
    super();
  }

  isGrantProtected(recordType: string): boolean {
    return this.registry.get(recordType)?.recordClass === 'GRT';
  }

  allowsGeneralDownload(recordType: string): boolean {
    return this.registry.get(recordType)?.generalDownload !== 'refused';
  }

  listsReadableOnly(recordType: string): boolean {
    return this.registry.get(recordType)?.listsReadableOnly === true;
  }

  async mayReadFile(
    caller: AttachmentCaller,
    file: { readonly id: string; readonly recordType: string },
  ): Promise<boolean> {
    const ask = this.registry.get(file.recordType)?.mayReadFile;
    if (ask === undefined) return true;
    const { tenantId, projectId, principal } = caller;
    return ask({ tenantId, projectId, partyOrgId: principal.orgId }, file.id);
  }

  async readableFiles<F extends { readonly id: string }>(
    caller: AttachmentCaller,
    recordType: string,
    files: readonly F[],
  ): Promise<F[]> {
    const ask = this.registry.get(recordType)?.readableFiles;
    if (ask === undefined) {
      const each = await Promise.all(
        files.map((file) => this.mayReadFile(caller, { id: file.id, recordType })),
      );
      return files.filter((_, index) => each[index]);
    }
    const { tenantId, projectId, principal } = caller;
    const ids = await ask(
      { tenantId, projectId, partyOrgId: principal.orgId },
      files.map((file) => file.id),
    );
    return files.filter((file) => ids.has(file.id));
  }

  async takesFiles(caller: AttachmentCaller, record: RecordReference): Promise<boolean> {
    const ask = this.registry.get(record.recordType)?.takesFiles;
    if (ask === undefined) return true;
    const { tenantId, projectId, principal } = caller;
    return ask({ tenantId, projectId, partyOrgId: principal.orgId }, record.recordId);
  }

  canAttach(caller: AttachmentCaller, record: RecordReference): Promise<boolean> {
    return this.allows(caller, 'attachment:add', record, true);
  }

  async assertAdmits(
    tx: TenantTransaction,
    caller: AttachmentCaller,
    { recordType, recordId }: RecordReference,
  ): Promise<void> {
    const registration = this.registry.get(recordType);
    const { tenantId, projectId, userId, principal } = caller;
    const admission =
      registration?.recordClass === 'GRT'
        ? await registration.admitFile(tx, {
            tenantId,
            projectId,
            recordId,
            userId,
            partyOrgId: principal.orgId,
          })
        : undefined;
    if (admission === undefined) {
      throw new AttachmentRecordInvalidError();
    }
    // Ownership first: a company that may not add learns nothing about the record's state.
    if (admission.ownerOrgId !== principal.orgId && admission.guestMayAdd !== true) {
      throw new DomainError(
        PROBLEM_CODES.forbidden,
        403,
        'You are not permitted to perform this action.',
      );
    }
    if (!admission.open) {
      throw new AttachmentRecordClosedError();
    }
  }

  canView(caller: AttachmentCaller, attachment: RecordReference): Promise<boolean> {
    return this.allows(caller, 'attachment:view', {
      recordType: attachment.recordType,
      recordId: attachment.recordId,
    });
  }

  private async allows(
    caller: AttachmentCaller,
    permission: Permission,
    record: RecordReference,
    needsParentWrite = false,
  ): Promise<boolean> {
    const registration = this.registry.get(record.recordType);
    if (registration === undefined) {
      return false;
    }
    const scope = {
      tenantId: caller.tenantId,
      projectId: caller.projectId,
      partyOrgId: caller.principal.orgId,
      principal: caller.principal,
    };
    const purpose = needsParentWrite ? 'write' : 'read';
    const resource = await registration.resolve(scope, record.recordId, purpose);
    // Whatever the module returns, the record must belong to this request's tenant and project.
    if (resource?.tenantId !== caller.tenantId || resource.projectId !== caller.projectId) {
      return false;
    }
    const allowed = (wanted: Permission): boolean =>
      decide({ principal: caller.principal, permission: wanted, resource }).effect === 'allow';
    if (!allowed(permission)) {
      return false;
    }
    // Spec 01 3.3.1: adding a file also needs a write or decision action on the parent record.
    const onParent =
      allowed(registration.parentViewPermission) &&
      (!(needsParentWrite && requiresParentWriteAction(permission)) ||
        [registration.parentWritePermission].flat().some(allowed));
    const { author } = registration;
    if (onParent || author === undefined) return onParent;
    return (
      allowed(author.permission) && (await author.holds(scope, record.recordId, caller.userId))
    );
  }
}
