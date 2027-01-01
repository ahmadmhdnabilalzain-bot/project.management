import type { Contact, Send, SubmittalDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { useSignedInUser } from '../../auth/session-context';
import { answerOf } from '../answer';
import { CommandError } from '../command-error';
import { useSubmittalTitle } from '../submittal-text';
import type { SendableFile } from './send-files';
import { useCreateSend, useSends } from './send-queries';

/** States in which the earlier message left, or may have. */
const GONE: ReadonlySet<Send['state']> = new Set(['waiting', 'sent', 'unknown']);

/** What leaves, to whom and what the answer was, read once more before it is sent. */
export function SendPreview({
  projectId,
  submittal,
  to,
  files,
  note,
  hasEntries,
  onBack,
  onClose,
  onSent,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly to: Contact;
  readonly files: readonly SendableFile[];
  readonly note: string;
  readonly hasEntries: boolean;
  readonly onBack: () => void;
  readonly onClose: () => void;
  readonly onSent: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const title = useSubmittalTitle()(submittal);
  const send = useCreateSend(user, projectId, submittal.id);
  const answer = answerOf(submittal);
  return (
    <Dialog
      isOpen
      hasEntries={hasEntries}
      title={t('submittals.send.previewTitle')}
      onClose={onClose}
      footer={
        <>
          <Button data-autofocus variant="secondary" onClick={onBack}>
            {t('submittals.send.back')}
          </Button>
          <Button
            isLoading={send.isPending}
            onClick={() => {
              send.mutate(
                {
                  revisionNo: submittal.revisionNo,
                  contactId: to.id,
                  attachmentIds: files.map((file) => file.id),
                  ...(note === '' ? {} : { note }),
                },
                { onSuccess: onSent },
              );
            }}
          >
            {t('submittals.send.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <AlreadySent projectId={projectId} submittal={submittal} contactId={to.id} />
        <p>
          <span className="block text-sm text-text-muted">{t('submittals.send.to')}</span>
          <bdi className="font-medium">{to.name}</bdi> · <bdi dir="ltr">{to.email}</bdi>
          <span className="block">
            <bdi>{to.subcontractorName}</bdi>
          </span>
        </p>
        <p>
          <bdi className="font-medium">{submittal.ref}</bdi>
          {' · '}
          {t('submittals.revisionNo', { number: submittal.revisionNo })}
          <span className="block">
            <bdi>{title}</bdi>
          </span>
        </p>
        {answer && (
          <p>
            <span className="block text-sm text-text-muted">{t('submittals.send.answer')}</span>
            <span className="font-medium">{t(`submittals.outcome.${answer.outcome}`)}</span>
            {answer.outcomeCode && (
              <> · {t('submittals.send.code', { code: answer.outcomeCode })}</>
            )}
            <span className="block">
              <bdi>{answer.organisationName}</bdi>
            </span>
          </p>
        )}
        <ul className="list-disc ps-5">
          {files.map((file) => (
            <li key={file.id}>
              <bdi className="break-all">{file.filename}</bdi>
              {' · '}
              <bdi>{file.organisationName}</bdi>
            </li>
          ))}
        </ul>
        {note !== '' && (
          <blockquote
            dir="auto"
            className="border-s-4 border-divider-strong ps-3 break-words whitespace-pre-wrap"
          >
            {note}
          </blockquote>
        )}
        <p className="text-sm text-text-muted">{t('submittals.send.previewBody')}</p>
        {send.error && <CommandError error={send.error} />}
      </div>
    </Dialog>
  );
}

/** Nothing stops a second message, so the sender is told of the first. */
function AlreadySent({
  projectId,
  submittal,
  contactId,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly contactId: string;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const user = useSignedInUser();
  const sends = useSends(user, projectId, submittal.id);
  const gone = (sends.data ?? []).filter(
    (send) => send.revisionNo === submittal.revisionNo && GONE.has(send.state),
  );
  const same = gone.find((send) => send.contactId === contactId);
  const earlier = same ?? gone[0];
  if (!earlier) return null;
  return (
    <p className="rounded-control border border-attention-line bg-attention-tint px-3 py-2 text-sm">
      {t(same ? 'submittals.send.alreadyHere' : 'submittals.send.alreadyElsewhere', {
        date: format.date(new Date(earlier.createdAt)),
        name: earlier.contactName ?? t('submittals.send.formerContact'),
      })}
    </p>
  );
}
