import type { Notice, NoticeList } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { NoticeStatusBadge } from './notice-status';
import { NOTICE_PATH } from './paths';
import { useNotices } from './queries';
import { ServeDialog } from './serve-dialog';

/** What has been served under the reader's contracts, the newest first. */
export function NoticesPage() {
  const { t } = useTranslation('commercial-terms');
  useDocumentTitle(t('notices.title'));
  const projectId = useProjectId() ?? '';
  const notices = useNotices(useSignedInUser(), projectId);
  const navigate = useNavigate();
  const [isServing, setServing] = useState(false);
  // The server offers contracts only to who may serve a notice under one.
  const choices: NoticeList['contractChoices'] = notices.data?.contractChoices ?? [];

  return (
    <>
      <PageHeader
        title={t('notices.title')}
        description={t('notices.intro')}
        actions={
          choices.length > 0 && (
            <Button
              onClick={() => {
                setServing(true);
              }}
            >
              {t('notices.new')}
            </Button>
          )
        }
      />
      {notices.error ? (
        <ErrorState
          title={t('notices.errorTitle')}
          error={notices.error}
          onRetry={() => void notices.refetch()}
          className="mb-4"
        />
      ) : null}
      {(!notices.error || notices.data) && (
        <Notices
          projectId={projectId}
          items={notices.data?.items ?? []}
          isLoading={notices.isPending}
        />
      )}
      {notices.data?.truncated && (
        <p role="status" className="mt-2 text-sm text-text-muted">
          {t('truncated', { count: notices.data.items.length })}
        </p>
      )}
      {isServing && (
        <ServeDialog
          projectId={projectId}
          contracts={choices}
          onClose={() => {
            setServing(false);
          }}
          onServed={(noticeId) => {
            void navigate({ to: NOTICE_PATH, params: { projectId, noticeId } });
          }}
        />
      )}
    </>
  );
}

/** A table from tablet width up; on a phone a list with the same facts. */
function Notices({
  projectId,
  items,
  isLoading,
}: {
  readonly projectId: string;
  readonly items: readonly Notice[];
  readonly isLoading: boolean;
}) {
  const { t } = useTranslation('commercial-terms');
  const format = useFormatters();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const empty = (
    <EmptyState
      headingLevel={2}
      title={t('notices.emptyTitle')}
      description={t('notices.emptyBody')}
    />
  );
  const subject = (notice: Notice) => (
    <Link
      to={NOTICE_PATH}
      params={{ projectId, noticeId: notice.id }}
      className="inline-flex min-h-6 items-center font-medium text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      <bdi>{notice.subject}</bdi>
    </Link>
  );
  const reference = (notice: Notice) => (
    <bdi>
      {notice.contractReference} · {notice.number}
    </bdi>
  );
  const due = (notice: Notice) =>
    notice.replyDueOn === null ? '—' : format.date(new Date(notice.replyDueOn));

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (items.length === 0) return empty;
    return (
      <ul
        aria-label={t('notices.caption')}
        className="overflow-hidden rounded-card border border-card-line bg-surface"
      >
        {items.map((notice) => (
          <li key={notice.id} className="border-b border-divider p-3 last:border-b-0">
            {subject(notice)}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-muted">
              <NoticeStatusBadge notice={notice} />
              {reference(notice)}
              <span>{t(`kind.${notice.kind}`)}</span>
              {notice.replyDueOn !== null && (
                <span>
                  {t('field.replyDueOn')}: {due(notice)}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const columns: readonly DataTableColumn<Notice>[] = [
    { key: 'subject', header: t('field.subject'), cell: subject },
    { key: 'contract', header: t('field.contract'), cell: reference },
    { key: 'kind', header: t('field.kind'), cell: (n) => t(`kind.${n.kind}`) },
    {
      key: 'served',
      header: t('field.servedOn'),
      cell: (n) => format.date(new Date(n.servedOn)),
    },
    { key: 'due', header: t('field.replyDueOn'), cell: due },
    { key: 'status', header: t('field.status'), cell: (n) => <NoticeStatusBadge notice={n} /> },
  ];
  return (
    <DataTable
      caption={t('notices.caption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={items}
      getRowId={(notice) => notice.id}
      isLoading={isLoading}
      emptyState={empty}
    />
  );
}
