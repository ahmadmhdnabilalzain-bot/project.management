import type { NoticeCloseStatus, NoticeDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, PageHeader, Skeleton, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CompanyNames } from './company-name';
import { FormDialog } from './form-dialog';
import { NoticeStatusBadge } from './notice-status';
import { NOTICES_PATH } from './paths';
import { useCloseNotice, useNotice } from './queries';

export function NoticePage() {
  const { t } = useTranslation('commercial-terms');
  const projectId = useProjectId() ?? '';
  const { noticeId = '' }: { noticeId?: string } = useParams({ strict: false });
  const notice = useNotice(useSignedInUser(), projectId, noticeId);

  if (notice.data) return <NoticeRecord projectId={projectId} notice={notice.data} />;
  // Hidden and missing look the same: the server does not say which.
  const { error } = notice;
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState
        title={t('notice.errorTitle')}
        error={error}
        onRetry={() => void notice.refetch()}
      />
    );
  }
  return <Skeleton />;
}

function NoticeRecord({
  projectId,
  notice,
}: {
  readonly projectId: string;
  readonly notice: NoticeDetail;
}) {
  const { t } = useTranslation('commercial-terms');
  const format = useFormatters();
  const [closing, setClosing] = useState<NoticeCloseStatus | null>(null);
  const title = t('notice.title', { number: notice.number });
  useDocumentTitle(title);
  const day = (value: string) => format.date(new Date(value));

  const facts = [
    { label: t('field.subject'), value: <bdi>{notice.subject}</bdi> },
    { label: t('field.contract'), value: <bdi>{notice.contractReference}</bdi> },
    { label: t('field.kind'), value: t(`kind.${notice.kind}`) },
    { label: t('field.clause'), value: <bdi>{notice.clause}</bdi> },
    { label: t('field.servedBy'), value: <CompanyNames companies={[notice.servedBy]} /> },
    { label: t('field.servedTo'), value: <CompanyNames companies={notice.servedTo} /> },
    { label: t('field.servedOn'), value: day(notice.servedOn) },
    notice.replyDueOn !== null && {
      label: t('field.replyDueOn'),
      value: day(notice.replyDueOn),
    },
    notice.closedOn !== null && { label: t('field.closedOn'), value: day(notice.closedOn) },
  ].filter((entry) => entry !== false);

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('notices.title'), to: NOTICES_PATH.replace('$projectId', projectId) },
          { label: title },
        ]}
        subtitle={<NoticeStatusBadge notice={notice} />}
        actions={
          <>
            {notice.canMarkReplied && (
              <Button
                onClick={() => {
                  setClosing('replied');
                }}
              >
                {t('notice.markReplied')}
              </Button>
            )}
            {notice.canWithdraw && (
              <Button
                variant="secondary"
                onClick={() => {
                  setClosing('withdrawn');
                }}
              >
                {t('notice.withdraw')}
              </Button>
            )}
          </>
        }
      />
      <Card>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
          {facts.map(({ label, value }) => (
            <div key={label} className="contents">
              <dt className="text-sm text-text-muted">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-text-muted">{t('notice.factsOnly')}</p>
      </Card>
      {closing !== null && (
        <CloseDialog
          projectId={projectId}
          notice={notice}
          status={closing}
          onClose={() => {
            setClosing(null);
          }}
        />
      )}
    </>
  );
}

function CloseDialog({
  projectId,
  notice,
  status,
  onClose,
}: {
  readonly projectId: string;
  readonly notice: NoticeDetail;
  readonly status: NoticeCloseStatus;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('commercial-terms');
  const close = useCloseNotice(useSignedInUser(), projectId, notice.id);
  // The version the person saw: a change meanwhile is refused, not overwritten.
  const [ifMatch] = useState(notice.rowVersion);
  const [on, setOn] = useState('');
  const [isChecked, setChecked] = useState(false);
  const isReply = status === 'replied';

  return (
    <FormDialog
      title={t(isReply ? 'notice.markReplied' : 'notice.withdraw')}
      submitLabel={t('form.record')}
      onClose={onClose}
      isSaving={close.isPending}
      error={close.error}
      onSubmit={() => {
        setChecked(true);
        if (on === '') return;
        close.mutate({ body: { status, on }, ifMatch }, { onSuccess: onClose });
      }}
    >
      <p className="text-text-muted">{t('notice.final')}</p>
      <TextField
        type="date"
        label={t(isReply ? 'notice.repliedOn' : 'notice.withdrawnOn')}
        required
        min={notice.servedOn}
        value={on}
        error={isChecked && on === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setOn(event.target.value);
        }}
      />
    </FormDialog>
  );
}
