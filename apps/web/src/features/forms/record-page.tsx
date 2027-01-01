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
          <Signed submission={submission} />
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

/** Who stands behind what is shown: the latest revision's signer, their company and when. */
function Signed({ submission }: { readonly submission: FormSubmissionDetail }) {
  const format = useFormatters();
  const signedBy = useSignedBy();
  const latest = submission.revisions.at(-1);
  if (latest === undefined || submission.status !== 'submitted') return null;
  return (
    <div className="border-s-4 border-accent ps-3">
      <p className="font-medium">{signedBy(latest)}</p>
      <p className="text-sm text-text-muted">{format.dateTime(new Date(latest.submittedAt))}</p>
    </div>
  );
}

function useSignedBy() {
  const { t, i18n } = useTranslation('forms');
  return ({ signer, signatureEventId }: FormSubmissionDetail['revisions'][number]) => {
    const isSigned = signatureEventId !== null;
    if (signer === null) return t(isSigned ? 'record.signed' : 'record.submitted');
    const company = (i18n.resolvedLanguage === 'ar' ? signer.companyAr : null) ?? signer.companyEn;
    return t(isSigned ? 'record.signedBy' : 'record.submittedBy', { name: signer.name, company });
  };
}

function Revisions({ submission }: { readonly submission: FormSubmissionDetail }) {
  const { t } = useTranslation('forms');
  const format = useFormatters();
  const signedBy = useSignedBy();
  // One revision is already named above the answers.
  if (submission.revisions.length < 2 && submission.status === 'submitted') return null;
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
            <p className="text-sm text-text-muted">{signedBy(revision)}</p>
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
