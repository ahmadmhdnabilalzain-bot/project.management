import type { SubmittalDetail } from '@pm/contracts';
import { documentsOf } from '../answer';
import { stampedKind, type DocumentKind } from '../answer-documents';

export interface SendableFile {
  readonly id: string;
  readonly kind: DocumentKind;
  readonly filename: string;
}

/** What can leave: the stamped files and the review sheets of the revision shown, once ready. */
export function sendableFiles(submittal: SubmittalDetail): readonly SendableFile[] {
  const { stamped, sheets } = documentsOf(submittal, submittal.revisionId);
  return [
    ...stamped.map((entry) => [stampedKind(submittal.kind), entry.file] as const),
    ...sheets.map((entry) => ['sheet', entry.file] as const),
  ].flatMap(([kind, file]) =>
    file ? [{ id: file.attachmentId, kind, filename: file.filename }] : [],
  );
}
