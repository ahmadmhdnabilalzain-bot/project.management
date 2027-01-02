import { MODEL_PART_NAME } from '../../platform/documents/model/part-key.js';
import { rowAddress } from './attachment.repository.js';
import type { PinoLogger } from 'nestjs-pino';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentTransition } from './attachment.repository.js';
import type { AttachmentStatus } from './attachment-status.js';

export type AttachmentLogger = Pick<PinoLogger, 'info' | 'warn'>;

/**
 * Where an object lives while the client uploads it, and where the server keeps the checked copy.
 * Pending keys start with a fixed prefix, not the tenant, because the upload identity's policy and
 * the bucket lifecycle rule (`infra/storage/`) can only name a literal prefix.
 */
export const PENDING_PREFIX = 'pending/';

/** The row-level security scope a key was built for. */
interface KeyScope {
  readonly tenantId: string;
  readonly projectId: string;
}

/**
 * Marks the keys of grant-protected files. A process that cannot ask about their rows must still
 * know such an object when it sees one, so the database requires the mark (migration P-GRTA).
 */
const PROTECTED_MARK = 'protected-';

interface KeyOwner extends KeyScope {
  readonly protectedFor?: string;
}

const nameOf = ({ protectedFor }: KeyOwner, id: string): string =>
  protectedFor === undefined ? id : `${PROTECTED_MARK}${id}`;

export const pendingKeyFor = (owner: KeyOwner, id: string): string =>
  `${PENDING_PREFIX}${owner.tenantId}/${owner.projectId}/${nameOf(owner, id)}`;

export const storedKeyFor = (owner: KeyOwner, id: string): string =>
  `t/${owner.tenantId}/${owner.projectId}/stored/${nameOf(owner, id)}`;

export const isProtectedKey = (key: string): boolean =>
  key.slice(key.lastIndexOf('/') + 1).startsWith(PROTECTED_MARK);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/**
 * The layouts of an object the sweep judges, each naming tenant then project: a row can only be
 * looked up under both. Matches "pending/<uuid>/<uuid>/<uuid>", "t/<uuid>/<uuid>/stored/<uuid>"
 * and a part of a model under "stored"; rejects "pending/<uuid>/<uuid>".
 */
const UPLOAD_KEY = new RegExp(
  `^(?:pending/(${UUID})/(${UUID})/(?:${PROTECTED_MARK})?${UUID}` +
    `|t/(${UUID})/(${UUID})/stored/(?:(?:${PROTECTED_MARK})?${UUID}|${MODEL_PART_NAME}))$`,
);

/** The scope a key was built for, or `undefined` if uploads do not write keys of that shape. */
export function scopeOfKey(key: string): KeyScope | undefined {
  const match = UPLOAD_KEY.exec(key);
  const tenantId = match?.[1] ?? match?.[3];
  const projectId = match?.[2] ?? match?.[4];
  return tenantId === undefined || projectId === undefined ? undefined : { tenantId, projectId };
}

/** The row names a key outside its tenant and project: never sign, read or copy it. */
export class AttachmentKeyMismatchError extends Error {
  constructor() {
    super('A storage key does not belong to the tenant and project of its attachment');
    this.name = 'AttachmentKeyMismatchError';
  }
}

export function assertOwnKey(attachment: KeyScope & { readonly storageKey: string }): void {
  const scope = scopeOfKey(attachment.storageKey);
  if (scope?.tenantId !== attachment.tenantId || scope.projectId !== attachment.projectId) {
    throw new AttachmentKeyMismatchError();
  }
}

/** The guarded update from the state `attachment` was read in. */
export function statusChange(
  attachment: AttachmentRecord,
  to: AttachmentStatus,
  now: Date,
  storageKey?: string,
): AttachmentTransition {
  return {
    ...rowAddress(attachment),
    id: attachment.id,
    from: attachment.status,
    expectedRowVersion: attachment.rowVersion,
    to,
    ...(storageKey === undefined ? {} : { storageKey }),
    now,
  };
}
