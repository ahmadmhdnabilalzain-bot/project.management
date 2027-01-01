import type { SubmittalKind, SubmittalReviewSheet } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, SheetIcon, SubmittalIcon } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal } from '../document-control/file-access';
import type { DecisionDocuments } from './answer';
import { isDrawingKind } from './file-roles';
import { useSaveAttachment } from './document-queries';
import { useRevisionFiles } from './file-queries';

export type DocumentKind = 'stampedDrawing' | 'stampedDocument' | 'sheet';

export const stampedKind = (kind: SubmittalKind): DocumentKind =>
  isDrawingKind(kind) ? 'stampedDrawing' : 'stampedDocument';

/** The documents that are ready, each to open in the viewer of the page or to save. */
export function ReadyDocuments({
  projectId,
  revisionId,
  kind,
  documents,
  revisionNo,
  onShow,
}: {
  readonly projectId: string;
  /** The revision the page shows: its list of files says whether this role opens any. */
  readonly revisionId: string;
  readonly kind: SubmittalKind;
  readonly documents: DecisionDocuments;
  /** Set for an earlier revision, whose buttons have to say which one they mean. */
  readonly revisionNo?: number;
  readonly onShow: (attachmentId: string) => void;
}) {
  const { t } = useTranslation('document-control');
  const save = useSaveAttachment(projectId);
  const user = useSignedInUser();
  const files = useRevisionFiles(user, projectId, revisionId);
  const entries: (readonly [DocumentKind, SubmittalReviewSheet])[] = [
    ...documents.stamped.map((entry) => [stampedKind(kind), entry] as const),
    ...documents.sheets.map((entry) => ['sheet', entry] as const),
  ];
  // Two approvers make two sheets: then each says whose it is.
  const isShared = new Set(entries.map(([, entry]) => entry.organisationId)).size > 1;
  const ready = entries.flatMap(([type, entry]) =>
    entry.file ? [{ type, entry, fileId: entry.file.attachmentId }] : [],
  );
  // An earlier revision also says what is not there yet; the answer above does for the latest.
  const states = revisionNo === undefined ? [] : entries.map(([, entry]) => entry.state);
  const notes = (['preparing', 'failed'] as const).filter((state) => states.includes(state));
  // A role that opens no file of the record is told nothing about its documents.
  if ((ready.length === 0 && notes.length === 0) || isRefusal(files.error)) return null;
  const nameOf = (action: 'open' | 'save', type: DocumentKind) => {
    const name = t(`submittals.answer.${action}.${type}`);
    return revisionNo === undefined
      ? name
      : t('submittals.answer.ofRevision', { name, number: revisionNo });
  };

  return (
    <div className="flex flex-col gap-2">
      {notes.map((state) => (
        <p key={state} className="text-sm text-text-muted">
          {t(`submittals.answer.earlier.${state}`, { number: revisionNo })}
        </p>
      ))}
      <ul className="flex flex-col divide-y divide-divider">
        {ready.map(({ type, entry, fileId }) => (
          <li
            key={fileId}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0"
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              {type === 'sheet' ? (
                <SubmittalIcon className="size-5 shrink-0 text-text-muted" />
              ) : (
                <SheetIcon className="size-5 shrink-0 text-text-muted" />
              )}
              <span>
                {t(`submittals.answer.document.${type}`)}
                {isShared && (
                  <span className="block font-normal text-text-muted">
                    <bdi>{entry.organisationName}</bdi>
                  </span>
                )}
              </span>
            </span>
            <span className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                aria-label={nameOf('open', type)}
                onClick={() => {
                  onShow(fileId);
                }}
              >
                {t('submittals.files.open')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                aria-label={nameOf('save', type)}
                isLoading={save.isPending && save.variables === fileId}
                onClick={() => {
                  save.mutate(fileId);
                }}
              >
                {t('submittals.files.save')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {save.error && (
        <p role="alert" className="text-sm text-critical">
          {t('submittals.answer.saveFailed')}
        </p>
      )}
    </div>
  );
}
