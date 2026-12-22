import { Inject, Injectable } from '@nestjs/common';
import { decide, type Permission, requiresParentWriteAction } from '@pm/policy';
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

  canAttach(caller: AttachmentCaller, record: RecordReference): Promise<boolean> {
    return this.allows(caller, 'attachment:add', record, true);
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
    const resource = await registration.resolve(
      { tenantId: caller.tenantId, projectId: caller.projectId },
      record.recordId,
    );
    // Whatever the module returns, the record must belong to this request's tenant and project.
    if (resource?.tenantId !== caller.tenantId || resource.projectId !== caller.projectId) {
      return false;
    }
    const allowed = (wanted: Permission): boolean =>
      decide({ principal: caller.principal, permission: wanted, resource }).effect === 'allow';
    if (!allowed(registration.parentViewPermission) || !allowed(permission)) {
      return false;
    }
    // Spec 01 3.3.1: adding a file also needs a write or decision action on the parent record.
    return (
      !(needsParentWrite && requiresParentWriteAction(permission)) ||
      allowed(registration.parentWritePermission)
    );
  }
}
