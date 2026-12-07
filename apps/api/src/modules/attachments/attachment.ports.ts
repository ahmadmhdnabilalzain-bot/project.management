import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { AttachmentCaller, AttachmentRecord, RecordReference } from './attachment.model.js';

/**
 * Object-level authorisation for attachments (ADR-0005, S01 R-17: attachments inherit the parent
 * record's permissions). The real implementation arrives with `@pm/policy`; until then the
 * module is wired to {@link DenyAllAttachmentAccessPolicy}.
 */
export abstract class AttachmentAccessPolicy {
  /** May the caller attach a file to this record (and does the record exist for them)? */
  abstract canAttach(caller: AttachmentCaller, record: RecordReference): Promise<boolean>;
  /** May the caller see this attachment? `false` is reported as 404, so ids cannot be probed (D-04). */
  abstract canView(caller: AttachmentCaller, attachment: AttachmentRecord): Promise<boolean>;
}

/** Deny by default (Standards §7): nothing is allowed until a real policy is bound. */
export class DenyAllAttachmentAccessPolicy extends AttachmentAccessPolicy {
  canAttach(): Promise<boolean> {
    return Promise.resolve(false);
  }
  canView(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

/** Identifies who is calling. The real implementation reads the verified session (ADR-0011). */
export abstract class AttachmentCallerResolver {
  /** Throws a 401 {@link DomainError} when the request carries no valid session. */
  abstract resolve(request: FastifyRequest): AttachmentCaller;
}

/** Until authentication lands every request is anonymous, so every request is refused. */
export class UnauthenticatedCallerResolver extends AttachmentCallerResolver {
  resolve(): never {
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
}

/** Time and identifiers are injected so tests control them (Standards §2). */
export abstract class AttachmentRuntime {
  abstract now(): Date;
  abstract newId(): string;
}
