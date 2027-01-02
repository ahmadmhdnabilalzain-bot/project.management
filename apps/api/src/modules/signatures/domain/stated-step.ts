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
  // A damaged list of files names none: the signature is found by its bytes and verified instead.
  const attachments = subject.safeParse(jsonOf(statement)).data?.subject.attachments ?? [];
  return attachments.some(
    (signed) =>
      signed.documentVersionId === file.documentVersionId && signed.sha256 === file.sha256,
  );
}

/**
 * Where in a workflow a signature was made, as its sealed statement says. Every signature made so
 * far is of a step decision, so `undefined` means a damaged record: the caller must not guess the
 * step, and a check of it answers `invalid`.
 */
export function statedStepOf(
  statement: Buffer,
): { readonly stepId: string; readonly outcome: string } | undefined {
  return stated.safeParse(jsonOf(statement)).data?.context;
}

/**
 * Whether the caller reads the step a signature says it was made on. A damaged statement names
 * none: whoever reads a result of the record may then learn that it is damaged.
 */
export function readsStatedStep(steps: ReadonlyMap<string, unknown>, statement: Buffer): boolean {
  const at = statedStepOf(statement);
  return at === undefined ? steps.size > 0 : steps.has(at.stepId);
}

function jsonOf(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return undefined; // Not JSON: as damaged as a wrong shape.
  }
}
