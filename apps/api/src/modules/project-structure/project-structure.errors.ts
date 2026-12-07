/**
 * Stable reasons a project-structure operation is refused. The same condition
 * always yields the same reason (Standards §5). There is no HTTP layer yet;
 * when one lands it maps these to problem codes (404 for the `*_not_found`
 * reasons, 409 for conflicts, 422 for the rest).
 */
export const STRUCTURE_ERROR_REASONS = {
  invalidInput: 'INVALID_INPUT',
  projectNotFound: 'PROJECT_NOT_FOUND',
  nodeNotFound: 'NODE_NOT_FOUND',
  parentNotFound: 'PARENT_NOT_FOUND',
  nestingNotAllowed: 'NESTING_NOT_ALLOWED',
  duplicateCode: 'DUPLICATE_SIBLING_CODE',
  rootExists: 'ROOT_EXISTS',
  cycle: 'CYCLE',
  depthExceeded: 'DEPTH_EXCEEDED',
  hasChildren: 'HAS_CHILDREN',
} as const;

export type StructureErrorReason =
  (typeof STRUCTURE_ERROR_REASONS)[keyof typeof STRUCTURE_ERROR_REASONS];

export class ProjectStructureError extends Error {
  constructor(
    readonly reason: StructureErrorReason,
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ProjectStructureError';
  }
}
