import type { SubcontractDetail, SubcontractTermsVersion } from '@pm/contracts';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, EmptyState, PageHeader } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { formatAmount } from '../contracts/money';
import { StatusBadge } from './badge';
import { ChargeDialog } from './charge-dialog';
import { Facts, type Fact } from './facts';
import { BACK_CHARGE_PATH, SUBCONTRACTS_PATH } from './paths';
import { useRaiseBackCharge, useSubcontract } from './queries';
import { RecordState } from './record-state';
import { TermsDialog } from './terms-dialog';

export function SubcontractPage() {
  const projectId = useProjectId() ?? '';
  const { contractId = '' }: { contractId?: string } = useParams({ strict: false });
  const { data, error, refetch } = useSubcontract(useSignedInUser(), projectId, contractId);
  const { t } = useTranslation('subcontracts');
  if (data) return <Subcontract key={data.contractId} projectId={projectId} item={data} />;
  return (
    <RecordState error={error} title={t('detail.errorTitle')} onRetry={() => void refetch()} />
  );
}

function Subcontract({
  projectId,
  item,
}: {
  readonly projectId: string;
  readonly item: SubcontractDetail;
}) {
  const { t } = useTranslation('subcontracts');
  useDocumentTitle(item.reference);
  const navigate = useNavigate();
  const [open, setOpen] = useState<'terms' | 'raise'>();
  const raise = useRaiseBackCharge(useSignedInUser(), projectId, item.contractId);
  const close = () => {
    setOpen(undefined);
  };
  const [current, ...earlier] = item.terms;

  return (
    <>
      <PageHeader
        title={item.reference}
        {...(item.title === null ? {} : { description: item.title })}
        breadcrumbs={[
          { label: t('title'), to: SUBCONTRACTS_PATH.replace('$projectId', projectId) },
          { label: item.reference },
        ]}
        actions={
          <>
            {item.canSetTerms && (
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen('terms');
                }}
              >
                {t(current ? 'terms.change' : 'terms.record')}
              </Button>
            )}
            {item.canRaise && (
              <Button
                onClick={() => {
                  setOpen('raise');
                }}
              >
                {t('charge.raise')}
              </Button>
            )}
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Charges projectId={projectId} item={item} />
        <Card title={t('field.terms')}>
          {current ? (
            <Terms version={current} />
          ) : (
            <p className="text-text-muted">{t('terms.none')}</p>
          )}
          {earlier.length > 0 && (
            <details className="mt-3">
              <summary className="min-h-6 cursor-pointer max-md:min-h-11">
                {t('terms.earlier', { count: earlier.length })}
              </summary>
              <ul className="divide-y divide-divider">
                {earlier.map((version) => (
                  <li key={version.id} className="py-2">
                    <Terms version={version} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>
      </div>
      {open === 'terms' && (
        <TermsDialog
          projectId={projectId}
          contractId={item.contractId}
          current={current}
          onClose={close}
        />
      )}
      {open === 'raise' && (
        <ChargeDialog
          title={t('charge.raise')}
          isSaving={raise.isPending}
          error={raise.error}
          onClose={close}
          onSave={(body) => {
            raise.mutate(body, {
              onSuccess: (id) => {
                close();
                void navigate({ to: BACK_CHARGE_PATH, params: { projectId, backChargeId: id } });
              },
            });
          }}
        />
      )}
    </>
  );
}

function Terms({ version }: { readonly version: SubcontractTermsVersion }) {
  const { t } = useTranslation('subcontracts');
  const format = useFormatters();
  const facts: readonly Fact[] = [
    { label: t('field.pricing'), value: t(`pricing.${version.pricing}`) },
    { label: t('field.scope'), value: <bdi>{version.scope}</bdi> },
    {
      label: t('field.payWhenPaid'),
      value:
        version.longStopDays === null
          ? t('no')
          : t('terms.longStop', { count: version.longStopDays }),
    },
    {
      label: t('field.responseDays'),
      value:
        version.backChargeResponseDays === null
          ? t('terms.noWindow')
          : t('days', { count: version.backChargeResponseDays }),
    },
    { label: t('field.recordedOn'), value: format.date(new Date(version.recordedAt)) },
  ];
  return <Facts facts={facts} />;
}

function Charges({
  projectId,
  item,
}: {
  readonly projectId: string;
  readonly item: SubcontractDetail;
}) {
  const { t } = useTranslation('subcontracts');
  const { locale } = useFormatters();
  return (
    <Card title={t('charge.list')}>
      {item.backCharges.length === 0 ? (
        <EmptyState
          headingLevel={3}
          title={t('charge.emptyTitle')}
          description={t('charge.emptyBody')}
        />
      ) : (
        <ul className="divide-y divide-divider">
          {item.backCharges.map((charge) => (
            <li key={charge.id} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-4">
                <Link
                  to={BACK_CHARGE_PATH}
                  params={{ projectId, backChargeId: charge.id }}
                  className="inline-flex min-h-6 items-center font-medium text-accent-text hover:underline max-md:min-h-11 max-md:underline"
                >
                  <bdi>{charge.ref}</bdi>
                </Link>
                <bdi className="font-medium">
                  {formatAmount(charge.amountMinor, charge.currency, locale)}
                </bdi>
              </div>
              <p className="break-words">
                <bdi>{charge.cause}</bdi>
              </p>
              <StatusBadge status={charge.status} />
            </li>
          ))}
        </ul>
      )}
      {item.backChargesTruncated && (
        <p role="status" className="mt-2 text-sm text-text-muted">
          {t('truncated', { count: item.backCharges.length })}
        </p>
      )}
    </Card>
  );
}
