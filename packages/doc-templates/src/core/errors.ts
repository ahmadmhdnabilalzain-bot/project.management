import type { z } from 'zod';

export interface InputIssue {
  readonly path: string;
  readonly message: string;
}

/** Template input that fails its schema. Carries field paths, never field values. */
export class TemplateInputError extends Error {
  readonly code = 'DOCGEN_INPUT_INVALID';

  constructor(
    readonly templateId: string,
    readonly issues: readonly InputIssue[],
  ) {
    super(`Invalid input for template ${templateId}: ${issues.map((i) => i.path).join(', ')}`);
    this.name = 'TemplateInputError';
  }
}

export function toInputIssues(error: z.ZodError, prefix: string): InputIssue[] {
  return error.issues.map((issue) => ({
    path: [prefix, ...issue.path.map(String)].join('.'),
    message: issue.message,
  }));
}
