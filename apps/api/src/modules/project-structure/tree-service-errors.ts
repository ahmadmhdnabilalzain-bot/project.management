import type { TreeKind } from '@pm/contracts';
import type { ZodType } from 'zod';
import {
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
} from '../../platform/database/pg-errors.js';
import { ProjectStructureError, STRUCTURE_ERROR_REASONS } from './project-structure.errors.js';

const TABLE_NAME_BY_KIND = { wbs: 'wbs_nodes', location: 'location_nodes' } as const;

/**
 * Turns the database's own integrity errors, which the service's checks
 * normally catch first, into the same domain errors: a same-path sibling or a
 * second WBS root that slipped past the checks (409), and a project that
 * vanished or was never the tenant's (404). Matched by constraint name, so an
 * unrelated failure returns null and the caller rethrows it unchanged.
 */
export function translateIntegrityError(
  kind: TreeKind,
  error: unknown,
): ProjectStructureError | null {
  const table = TABLE_NAME_BY_KIND[kind];
  if (isUniqueViolation(error, `${table}_project_path_live_uq`)) {
    return new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.duplicateCode,
      'A sibling with this code already exists.',
      { cause: error },
    );
  }
  if (kind === 'wbs' && isUniqueViolation(error, `${table}_project_root_live_uq`)) {
    return new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.rootExists,
      'The project already has a WBS root.',
      { cause: error },
    );
  }
  if (kind === 'wbs' && isCheckViolation(error, 'progress_node_has_entries')) {
    return new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.hasProgressEntries,
      'This node has progress entries, so it cannot get children.',
      { cause: error },
    );
  }
  if (isForeignKeyViolation(error, [`${table}_project_fk`])) {
    return new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.projectNotFound,
      'Project not found.',
      { cause: error },
    );
  }
  return null;
}

/** Validates untrusted input against a schema; a failure is an INVALID_INPUT domain error. */
export function parseInput<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.invalidInput,
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
      { cause: parsed.error },
    );
  }
  return parsed.data;
}
