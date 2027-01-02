import type { PlantAssetDetail } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { AssetDialog } from './asset-dialog';
import { CertificatesCard } from './certificates-card';
import { DemobiliseDialog, MoveDialog } from './move-dialog';
import { REGISTER_PATH } from './paths';
import { usePlantAsset, usePlantRegister } from './queries';
import { CertificationBadge, usePlantNames } from './text';

/** One machine: what it is, whether it may be worked, and where it has stood. */
export function AssetPage() {
  const projectId = useProjectId() ?? '';
  const { assetId = '' }: { assetId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = usePlantAsset(user, projectId, assetId);
  const { t } = useTranslation('plant');

  if (data) return <AssetRecord key={data.id} projectId={projectId} asset={data} />;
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

type Open = 'edit' | 'move' | 'demobilise' | undefined;

function AssetRecord({
  projectId,
  asset,
}: {
  readonly projectId: string;
  readonly asset: PlantAssetDetail;
}) {
  const { t } = useTranslation('plant');
  const user = useSignedInUser();
  const [open, setOpen] = useState<Open>();
  // The companies and places a change may name come with the register.
  const register = usePlantRegister(user, projectId);
  const choices = register.data?.choices;
  useDocumentTitle(asset.makeModel);
  const may = (action: PlantAssetDetail['actions'][number]) => asset.actions.includes(action);
  const close = () => {
    setOpen(undefined);
  };
  const button = (action: Exclude<Open, undefined>, label: string, isSecondary = true) => (
    <Button
      variant={isSecondary ? 'secondary' : 'primary'}
      onClick={() => {
        setOpen(action);
      }}
    >
      {label}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={asset.makeModel}
        breadcrumbs={[
          { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: asset.ref },
        ]}
        subtitle={
          <span className="flex flex-wrap items-center gap-3">
            <bdi className="text-text-muted">{asset.ref}</bdi>
            <CertificationBadge state={asset.certification} />
          </span>
        }
        actions={
          <>
            {may('move') && button('move', t('move.open'), false)}
            {may('edit') && button('edit', t('edit'))}
            {may('demobilise') && button('demobilise', t('demobilise.open'))}
          </>
        }
      />
      {asset.certification === 'missing' && (
        <p className="mb-4 max-w-prose text-sm text-text-muted">{t('detail.notReady')}</p>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <CertificatesCard projectId={projectId} asset={asset} />
          <History asset={asset} />
        </div>
        <Facts asset={asset} />
      </div>
      <p className="mt-6">
        <Link to={REGISTER_PATH} params={{ projectId }} className="text-accent-text underline">
          {t('detail.back')}
        </Link>
      </p>
      {open === 'edit' && choices && (
        <AssetDialog projectId={projectId} asset={asset} choices={choices} onClose={close} />
      )}
      {open === 'move' && choices && (
        <MoveDialog
          projectId={projectId}
          asset={asset}
          places={choices.locations}
          onClose={close}
        />
      )}
      {open === 'demobilise' && (
        <DemobiliseDialog projectId={projectId} asset={asset} onClose={close} />
      )}
    </>
  );
}

function Facts({ asset }: { readonly asset: PlantAssetDetail }) {
  const { t } = useTranslation('plant');
  const format = useFormatters();
  const names = usePlantNames();
  const date = (value: string | null) => (value === null ? null : format.date(new Date(value)));
  const capacity =
    asset.capacityValue === null || asset.capacityUnit === null
      ? null
      : `${String(asset.capacityValue)} ${t(`unit.${asset.capacityUnit}`)}`;
  const facts: readonly (readonly [string, string | null])[] = [
    [t('form.category'), t(`category.${asset.category}`)],
    [t('form.ownership'), t(`ownership.${asset.ownership}`)],
    [t('form.serialNo'), asset.serialNo],
    [t('form.plateNo'), asset.plateNo],
    [t('form.capacity'), capacity],
    [t('form.year'), asset.yearOfManufacture?.toString() ?? null],
    [t('form.userOrgId'), names.company(asset.user)],
    [t('form.ownerOrgId'), names.company(asset.owner)],
    [t('register.place'), asset.location === null ? null : names.place(asset.location)],
    [t('detail.onSiteFrom'), date(asset.onSiteFrom)],
    [t('form.expectedReleaseOn'), date(asset.expectedReleaseOn)],
    [t('detail.demobilisedOn'), date(asset.demobilisedOn)],
  ];
  return (
    <Card title={t('detail.facts')}>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
        {facts
          .filter(([, value]) => value !== null)
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-text-muted">{label}</dt>
              <dd className="min-w-0 wrap-anywhere">
                <bdi>{value}</bdi>
              </dd>
            </div>
          ))}
      </dl>
    </Card>
  );
}

function History({ asset }: { readonly asset: PlantAssetDetail }) {
  const { t } = useTranslation('plant');
  const format = useFormatters();
  const names = usePlantNames();
  return (
    <Card title={t('history.title')}>
      {asset.moves.length === 0 ? (
        <p className="text-text-muted">{t('history.none')}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-divider">
          {asset.moves.map((move) => (
            <li key={move.movedAt} className="flex flex-wrap justify-between gap-2 py-2">
              <bdi className="font-medium">{names.place(move.to)}</bdi>
              <span className="text-sm text-text-muted">
                {format.dateTime(new Date(move.movedAt))}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
