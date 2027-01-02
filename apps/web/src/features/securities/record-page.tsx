import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ShortBadge, StandingBadge } from './badges';
import { EndDialog, ExtendDialog } from './change-dialogs';
import { useSecurity } from './queries';
import { FAMILY_PATHS, isBond, type Family, type Security } from './securities';
import { ValueCard } from './value-card';

export const BondPage = () => <RecordPage family="bonds" />;
export const PolicyPage = () => <RecordPage family="insurance" />;

function RecordPage({ family }: { readonly family: Family }) {
  const projectId = useProjectId() ?? '';
  const params: { bondId?: string; policyId?: string } = useParams({ strict: false });
  const id = params.bondId ?? params.policyId ?? '';
  const { data, error, refetch } = useSecurity(useSignedInUser(), projectId, family, id);
  const { t } = useTranslation('securities');

  if (data) return <Record key={data.id} family={family} projectId={projectId} item={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState title={t('detail.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  return <Skeleton />;
}

function useFacts(item: Security) {
  const { t } = useTranslation('securities');
  const format = useFormatters();
  const date = (value: string) => format.date(new Date(value));
  const own = isBond(item)
    ? [
        { label: t('field.kind'), value: t(`kind.${item.kind}`) },
        { label: t('field.issuer'), value: <bdi>{item.issuerName}</bdi> },
        { label: t('field.issuedOn'), value: date(item.issuedOn) },
        item.requiredUntil && {
          label: t('field.requiredUntil'),
          value: date(item.requiredUntil),
        },
      ]
    : [
        { label: t('field.class'), value: t(`class.${item.class}`) },
        { label: t('field.insurer'), value: <bdi>{item.insurerName}</bdi> },
        { label: t('field.insuredParties'), value: <bdi>{item.insuredParties}</bdi> },
        { label: t('field.startsOn'), value: date(item.startsOn) },
      ];
  return [
    { label: t('field.contract'), value: <bdi>{item.contractReference}</bdi> },
    ...own,
    { label: t('field.expiresOn'), value: date(item.expiresOn) },
    item.lastWarningOn && { label: t('field.lastWarningOn'), value: date(item.lastWarningOn) },
    item.endReason && {
      label: t('field.endReason'),
      value: <bdi>{item.endReason}</bdi>,
    },
  ].filter((entry) => !!entry);
}

function Record({
  family,
  projectId,
  item,
}: {
  readonly family: Family;
  readonly projectId: string;
  readonly item: Security;
}) {
  const { t } = useTranslation('securities');
  const format = useFormatters();
  const facts = useFacts(item);
  const [open, setOpen] = useState<'extend' | 'end'>();
  const title = isBond(item) ? t(`kind.${item.kind}`) : t(`class.${item.class}`);
  useDocumentTitle(title);
  const done = () => {
    setOpen(undefined);
  };
  const dialog = { family, projectId, item, onClose: done };

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          {
            label: t(`${family}.title`),
            to: FAMILY_PATHS[family].register.replace('$projectId', projectId),
          },
          { label: item.contractReference },
        ]}
        subtitle={
          <div className="flex flex-wrap gap-4">
            <StandingBadge item={item} />
            {item.short && <ShortBadge />}
          </div>
        }
        actions={
          <>
            {item.canEdit && (
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen('extend');
                }}
              >
                {t('detail.extend')}
              </Button>
            )}
            {item.canEnd && (
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen('end');
                }}
              >
                {t('detail.end')}
              </Button>
            )}
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('detail.title')}>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {facts.map(({ label, value }) => (
                <div key={label} className="contents">
                  <dt className="text-sm text-text-muted">{label}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {item.extensions.length > 0 && (
            <Card title={t('detail.history')}>
              <ul className="divide-y divide-divider">
                {item.extensions.map((extension) => (
                  <li key={extension.expiresOn} className="py-2">
                    <p>
                      {t('detail.extended', {
                        from: format.date(new Date(extension.previousExpiresOn)),
                        to: format.date(new Date(extension.expiresOn)),
                      })}
                    </p>
                    <p dir="auto" className="break-words text-sm text-text-muted">
                      {extension.reason}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        {item.showsValue && (
          <ValueCard family={family} projectId={projectId} id={item.id} canWrite={item.canEdit} />
        )}
      </div>
      {open === 'extend' && <ExtendDialog {...dialog} />}
      {open === 'end' && <EndDialog {...dialog} />}
    </>
  );
}
