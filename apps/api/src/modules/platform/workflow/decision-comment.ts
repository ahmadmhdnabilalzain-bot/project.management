import { decisionCommentSchema } from '@pm/contracts';
import { sha256Hex } from '../../../platform/audit/canonical-json.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';

/** A comment as it is stored, and the SHA-256 that stands for it outside the decision row. */
export interface DecisionComment {
  readonly text: string;
  readonly sha256: string;
}

/**
 * The one way a decision's comment is trimmed and hashed. The engine stores `text`; the audit
 * trail and a signature seal carry `sha256`, so a seal made from the words a person typed matches
 * the row. Refuses what cannot be stored (400).
 */
export function decisionComment(raw: string): DecisionComment {
  const parsed = decisionCommentSchema.safeParse(raw);
  if (!parsed.success) {
    throw new RequestValidationError(
      parsed.error.issues.map((issue) => ({ path: 'comment', message: issue.message })),
    );
  }
  return { text: parsed.data, sha256: sha256Hex(parsed.data) };
}
