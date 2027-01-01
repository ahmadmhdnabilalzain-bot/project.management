import type { FormSubmissionDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { AnswersView } from './answers-view';
import { CorrectDialog } from './correct-dialog';
import { FillForm } from './fill-form';
import { REGISTER_PATH } from './paths';
import { FORM_PERMISSIONS } from './permissions';
import { useSubmission } from './queries';
import { useWords } from './words';

/** One filled-in form: filled in while it is a draft, read once it is submitted. */
export function RecordPage() {
  const { t } = useTranslation('forms');
  const words = useWords();
  const projectId = useProjectId() ?? '';
  const { submissionId = '' }: { submissionId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const can = useCan();
  const record = useSubmission(user, projectId, submissionId);
  const submission = record.data;
  useDocumentTitle(submission ? `${submission.ref} ${words(submission.title)}` : t('title'));

  if (record.error && !submission) {
    return (
      <ErrorState
        title={t('record.errorTitle')}
        error={record.error}
        onRetry={() => void record.refetch()}
      />
    );
  }
  if (!submission) return <Skeleton className="h-64" />;
  const isDraft = submission.status === 'draft';

  return (
    <>
      <PageHeader
        title={words(submission.title)}
        breadcrumbs={[
          // A role may fill in a form and read no register: it is not led to one.
          ...(can(FORM_PERMISSIONS.view)
            ? [{ label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) }]
            : []),
          { label: submission.ref },
        ]}
        subtitle={
          <span className="flex flex-wrap items-center gap-3">
            <bdi className="font-medium">{submission.ref}</bdi>
            <Badge tone={isDraft ? 'neutral' : 'success'}>{t(`status.${submission.status}`)}</Badge>
          </span>
        }
      />
      {isDraft && submission.isMine ? (
        // A correction opens the next draft: the form then starts again from the server's answers.
        <FillForm
          key={`${submission.id}:${String(submission.revisionNo)}`}
          projectId={projectId}
          submission={submission}
        />
      ) : (
        <div className="flex max-w-3xl flex-col gap-4">
          <Correct projectId={projectId} submission={submission} />
          <AnswersView projectId={projectId} submission={submission} />
          <Revisions submission={submission} />
        </div>
      )}
    </>
  );
}

function Correct({
  projectId,
  submission,
}: {
  readonly projectId: string;
  readonly submission: FormSubmissionDetail;
}) {
  const { t } = useTranslation('forms');
  const [isOpen, setOpen] = useState(false);
  if (!submission.isMine || submission.status !== 'submitted') return null;
  return (
    <>
      <Button
        variant="secondary"
        className="self-start"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('correct.open')}
      </Button>
      {isOpen && (
        <CorrectDialog
          projectId={projectId}
          submission={submission}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function Revisions({ submission }: { readonly submission: FormSubmissionDetail }) {
  const { t } = useTranslation('forms');
  const format = useFormatters();
  if (submission.revisions.length === 0) return null;
  return (
    <Card title={t('record.revisions')}>
      <ul className="flex flex-col divide-y divide-divider">
        {submission.revisions.map((revision) => (
          <li key={revision.revisionNo} className="py-2">
            <p className="font-medium">
              {t('record.revision', { number: revision.revisionNo })}
              <span className="ms-2 font-normal text-text-muted">
                {format.dateTime(new Date(revision.submittedAt))}
              </span>
            </p>
            {revision.signatureEventId !== null && (
              <p className="text-sm text-text-muted">{t('record.signed')}</p>
            )}
            {revision.correctionReason !== null && (
              <p dir="auto" className="break-words">
                {revision.correctionReason}
              </p>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
