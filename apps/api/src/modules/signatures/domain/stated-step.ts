import { z } from 'zod';

const stated = z.object({ context: z.object({ stepId: z.uuid(), outcome: z.string() }) });

const subject = z.object({
  subject: z.object({
    attachments: z.array(z.object({ documentVersionId: z.uuid(), sha256: z.string() })),
  }),
});

/** Whether the sealed statement of a signature lists these bytes under this document. */
export function statesFile(
  statement: Buffer,
  file: { readonly documentVersionId: string; readonly sha256: string },
): boolean {
  return subject
    .parse(JSON.parse(statement.toString('utf8')))
    .subject.attachments.some(
      (signed) =>
        signed.documentVersionId === file.documentVersionId && signed.sha256 === file.sha256,
    );
}

/**
 * Where in a workflow a signature was made, as its sealed statement says. Every signature made so
 * far is of a step decision, so a statement without one is an error and not an empty answer.
 */
export function statedStepOf(statement: Buffer): {
  readonly stepId: string;
  readonly outcome: string;
} {
  return stated.parse(JSON.parse(statement.toString('utf8'))).context;
}
