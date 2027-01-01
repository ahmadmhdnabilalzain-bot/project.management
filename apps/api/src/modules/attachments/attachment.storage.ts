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

/**
 * Where a row lives: in one project, or, for a private file, under the company that holds it.
 * Exactly one of the two is set.
 */
export interface FileHome {
  readonly tenantId: string;
  readonly projectId?: string | undefined;
  readonly ownerOrgId?: string | undefined;
}

/**
 * Marks the keys of grant-protected files. A process that cannot ask about their rows must still
 * know such an object when it sees one, so the database requires the mark (migration P-GRTA).
 */
const PROTECTED_MARK = 'protected-';
/** Precedes the holding company in the key of a private file. */
const PRIVATE_SEGMENT = 'private/';

interface KeyOwner extends FileHome {
  readonly protectedFor?: string;
}

/** The row or key does not name exactly one place: never sign, read or copy it. */
export class AttachmentKeyMismatchError extends Error {
  constructor() {
    super('A storage key does not belong to the tenant and home of its attachment');
    this.name = 'AttachmentKeyMismatchError';
  }
}

const homeSegment = ({ projectId, ownerOrgId }: FileHome): string => {
  if (projectId !== undefined && ownerOrgId === undefined) return projectId;
  if (ownerOrgId !== undefined && projectId === undefined) return `${PRIVATE_SEGMENT}${ownerOrgId}`;
  throw new AttachmentKeyMismatchError();
};

const nameOf = ({ protectedFor }: KeyOwner, id: string): string =>
  protectedFor === undefined ? id : `${PROTECTED_MARK}${id}`;

export const pendingKeyFor = (owner: KeyOwner, id: string): string =>
  `${PENDING_PREFIX}${owner.tenantId}/${homeSegment(owner)}/${nameOf(owner, id)}`;

export const storedKeyFor = (owner: KeyOwner, id: string): string =>
  `t/${owner.tenantId}/${homeSegment(owner)}/stored/${nameOf(owner, id)}`;

export const isProtectedKey = (key: string): boolean =>
  key.slice(key.lastIndexOf('/') + 1).startsWith(PROTECTED_MARK);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const HOME = `((?:${PRIVATE_SEGMENT})?${UUID})`;
/**
 * The two layouts an upload object can have, each naming the tenant, then the home: a row can only
 * be looked up under both. Matches "pending/<uuid>/<uuid>/<uuid>", "t/<uuid>/<uuid>/stored/<uuid>"
 * and the same with "private/<uuid>" as the home; rejects "pending/<uuid>/<uuid>".
 */
const UPLOAD_KEY = new RegExp(
  `^(?:pending/(${UUID})/${HOME}|t/(${UUID})/${HOME}/stored)/(?:${PROTECTED_MARK})?${UUID}$`,
);

/** The scope a key was built for, or `undefined` if uploads do not write keys of that shape. */
export function scopeOfKey(key: string): FileHome | undefined {
  const match = UPLOAD_KEY.exec(key);
  const tenantId = match?.[1] ?? match?.[3];
  const home = match?.[2] ?? match?.[4];
  if (tenantId === undefined || home === undefined) return undefined;
  return home.startsWith(PRIVATE_SEGMENT)
    ? { tenantId, ownerOrgId: home.slice(PRIVATE_SEGMENT.length) }
    : { tenantId, projectId: home };
}

export function assertOwnKey(attachment: FileHome & { readonly storageKey: string }): void {
  const scope = scopeOfKey(attachment.storageKey);
  if (scope?.tenantId !== attachment.tenantId || homeSegment(scope) !== homeSegment(attachment)) {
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
