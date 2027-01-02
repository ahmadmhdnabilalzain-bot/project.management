import { PROBLEM_CODES, QUALITY_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** A missing request and a hidden one are the same answer (design 04 §2.2). */
export const inspectionNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const inspectionForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const referenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const noInspector = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'No consultant on this project has anybody who can inspect this.',
  );

export const notEditable = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.inspectionNotEditable,
    422,
    'The request cannot be changed in this state.',
  );

export const alreadyDecided = (): DomainError =>
  new DomainError(QUALITY_PROBLEM_CODES.wirAlreadyDecided, 422, 'The result is already recorded.');

export const notBookable = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.inspectionNotBookable,
    422,
    'The booking does not allow this now. Read the request again.',
  );

export const slotInvalid = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.slotInvalid,
    422,
    'The time must lie ahead and end after it starts.',
  );

export const checklistIncomplete = (itemKeys: readonly string[]): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.checklistIncomplete,
    422,
    'Answer every mandatory item first.',
    { fieldErrors: itemKeys.map((itemKey) => ({ path: itemKey, message: 'UNANSWERED' })) },
  );

export const openCommentActions = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.openCommentActions,
    422,
    'Actions of an earlier inspection of this activity and place are still open.',
  );

export const actionsNeeded = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'An approval with comments needs at least one action written first.',
  );

export const actionNotOpen = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.inspectionNotEditable,
    422,
    'The action is not in a state that takes this.',
  );

export const materialApprovalEnded = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.mirMasNotApproved,
    422,
    'The named material submittal is no longer approved: reject the delivery or send it back.',
  );

export const materialMismatch = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.mirMasMismatch,
    422,
    'The delivery is not the approved material: reject it or send it back for a new approval.',
  );
