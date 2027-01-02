import { useTranslation } from 'react-i18next';
import { Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { MusterWarning } from './muster-warning';
import { useNames } from './names';
import { TODAY_PATH } from './paths';
import { PersonList } from './person-list';
import { useHeadcount, useMuster } from './queries';
import { usePresentRows } from './use-present-rows';

// The people of earlier days stand last, so that those of today stay readable.
const GROUPS = ['accountedFor', 'lowAssurance', 'unconfirmed', 'noExit'] as const;

/** The evacuation list. The groups are never added together. */
export function MusterPage() {
  const { t } = useTranslation('attendance');
  useDocumentTitle(t('muster.title'));
  const format = useFormatters();
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const names = useNames(useHeadcount(user, projectId).data);
  const muster = useMuster(user, projectId);
  const rows = usePresentRows(names);
  const answer = muster.data;

  return (
    <>
      <PageHeader
        title={t('muster.title')}
        {...(answer
          ? { description: t('muster.asAt', { time: format.time(new Date(answer.at)) }) }
          : {})}
        breadcrumbs={[
          { label: t('title'), to: TODAY_PATH.replace('$projectId', projectId) },
          { label: t('muster.title') },
        ]}
      />
      {muster.error && (
        <ErrorState
          title={t('errorTitle')}
          error={muster.error}
          onRetry={() => void muster.refetch()}
          className="mb-4"
        />
      )}
      {muster.isPending && <Skeleton />}
      {answer && !answer.complete && (
        <MusterWarning gates={answer.gates} others={answer.otherSilentGates} />
      )}
      {answer &&
        GROUPS.map((group) => (
          <Card
            key={group}
            title={`${t(`muster.${group}`)} (${format.number(answer[group].length)})`}
          >
            <p className="mb-2 text-sm text-text-muted">{t(`muster.${group}Hint`)}</p>
            {answer[group].length === 0 ? (
              <p className="text-text-muted">{t('muster.none')}</p>
            ) : (
              <PersonList
                label={t(`muster.${group}`)}
                rows={rows(answer[group], group === 'noExit' ? 'noExitSince' : 'since')}
              />
            )}
          </Card>
        ))}
    </>
  );
}
