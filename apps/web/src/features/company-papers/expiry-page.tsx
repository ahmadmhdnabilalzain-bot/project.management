import type { ExpiryItem } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { daysUntil } from './paper-state';
import { NamesError, ShowMore, Stack } from './parts';
import { PAPERS_PATH, PERSON_PATH } from './paths';
import { useCompany, useExpiryWatch } from './queries';
import { usePaperWords } from './words';

/** The bands of the renewal calendar, by the days left. */
const BANDS = [
  { key: 'expired', upTo: -1, tone: 'danger' },
  { key: 'd30', upTo: 30, tone: 'warning' },
  { key: 'd60', upTo: 60, tone: 'warning' },
  { key: 'd90', upTo: 90, tone: 'info' },
] as const;

const bandOf = (item: ExpiryItem) => {
  const days = daysUntil(item.expiryDate);
  return BANDS.find((band) => days <= band.upTo)?.key ?? 'd90';
};

export function ExpiryPage() {
  const { may } = useCompany();
  return may('expiry_watch:view') ? <Expiry /> : <NotFoundPage />;
}

function Expiry() {
  const { t } = useTranslation('company-papers');
  useDocumentTitle(t('expiry.title'));
  const watch = useExpiryWatch();
  const words = usePaperWords();
  const whose = (item: ExpiryItem) =>
    item.personName ?? words.companyName(item.companyOrganisationId);
  return (
    <Stack>
      <PageHeader isMain title={t('expiry.title')} description={t('expiry.description')} />
      <NamesError />
      {watch.isPending ? (
        <Skeleton />
      ) : watch.data === undefined ? (
        <ErrorState
          title={t('loadFailed')}
          error={watch.error}
          onRetry={() => void watch.refetch()}
        />
      ) : watch.rows.length === 0 ? (
        <EmptyState headingLevel={2} title={t('expiry.empty')} />
      ) : (
        <>
          {BANDS.map((band) => {
            const rows = watch.rows.filter((item) => bandOf(item) === band.key);
            if (rows.length === 0) return null;
            return (
              <DataTable
                key={band.key}
                caption={t(`expiry.${band.key}`)}
                rows={rows}
                getRowId={(item) => item.documentId}
                columns={[
                  {
                    key: 'whose',
                    header: t('expiry.whose'),
                    cell: (item) =>
                      item.personId === null ? (
                        <Link
                          to={PAPERS_PATH}
                          search={{ company: item.companyOrganisationId }}
                          className="font-medium underline"
                        >
                          <bdi>{whose(item)}</bdi>
                        </Link>
                      ) : (
                        <Link
                          to={PERSON_PATH}
                          params={{ personId: item.personId }}
                          className="font-medium underline"
                        >
                          <bdi>{whose(item)}</bdi>
                        </Link>
                      ),
                  },
                  {
                    key: 'type',
                    header: t('paper.type'),
                    cell: (item) => words.typeByCode(item.typeCode),
                  },
                  {
                    key: 'expires',
                    header: t('paper.expires'),
                    cell: (item) => <Badge tone={band.tone}>{words.day(item.expiryDate)}</Badge>,
                  },
                ]}
              />
            );
          })}
          <ShowMore list={watch} />
        </>
      )}
    </Stack>
  );
}
