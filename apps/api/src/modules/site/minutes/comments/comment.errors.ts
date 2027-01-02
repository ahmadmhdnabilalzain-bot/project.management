import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../../platform/errors/domain-error.js';

export class CommentWindowClosedError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.commentWindowClosed, 422, 'The minutes no longer take comments.');
  }
}

export class CommentsOpenError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.minutesCommentsOpen, 422, 'A comment on these minutes is not answered.');
  }
}

export class CommentResolvedError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.minutesCommentResolved, 422, 'The comment is answered already.');
  }
}

export class CommentItemError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.referenceInvalid, 422, 'itemKey names no item of these minutes.');
  }
}

export class NotTheCommenterError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.forbidden, 403, 'The company that issued the minutes does not comment.');
  }
}

export class NotTheAnswererError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.forbidden, 403, 'Only the company that issued the minutes answers.');
  }
}
