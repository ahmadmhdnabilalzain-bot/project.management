import type { PlantAsset } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DataTable,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { ASSET_PATH } from './paths';
import { CertificationBadge, usePlantNames } from './text';

interface TableProps {
  readonly projectId: string;
  readonly rows: readonly PlantAsset[];
  readonly isLoading: boolean;
  readonly empty: ReactNode;
}

/** A table from tablet width up; on a phone a list with the same facts. */
export function RegisterTable({ projectId, rows, isLoading, empty }: TableProps) {
  const { t } = useTranslation('plant');
  const format = useFormatters();
  const names = usePlantNames();
  const isPhone = useMediaQuery(PHONE_QUERY);

  const reference = (asset: PlantAsset) => (
    <Link
      to={ASSET_PATH}
      params={{ projectId, assetId: asset.id }}
      className="inline-flex min-h-6 items-center font-medium whitespace-nowrap text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      <bdi>{asset.ref}</bdi>
    </Link>
  );
  const machine = (asset: PlantAsset) => (
    <span className="flex flex-col">
      {/* Wrapped, so a Latin name isolates its direction without moving to the other side. */}
      <span>
        <bdi>{asset.makeModel}</bdi>
      </span>
      <span className="text-sm text-text-muted">
        {t(`category.${asset.category}`)}
        {asset.serialNo !== null && (
          <>
            {' · '}
            <bdi>{asset.serialNo}</bdi>
          </>
        )}
      </span>
    </span>
  );
  const certification = (asset: PlantAsset) => (
    <span className="flex flex-col">
      <CertificationBadge state={asset.certification} />
      {asset.certificateValidTo !== null && (
        <span className="text-sm text-text-muted">
          {t('register.validTo', { date: format.date(new Date(asset.certificateValidTo)) })}
        </span>
      )}
    </span>
  );
  const place = (asset: PlantAsset) => {
    if (asset.status === 'demobilised') return t('status.demobilised');
    return asset.location === null ? t('status.registered') : names.place(asset.location);
  };
  const footer = rows.length > 0 && !isLoading && (
    <p role="status" className="text-sm text-text-muted">
      {t('register.count', { count: rows.length })}
    </p>
  );

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (rows.length === 0) return empty;
    return (
      <div className="overflow-hidden rounded-card border border-card-line bg-surface">
        <ul aria-label={t('register.caption')}>
          {rows.map((asset) => (
            <li key={asset.id} className="border-b border-divider p-3 last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {reference(asset)}
                <CertificationBadge state={asset.certification} />
              </div>
              {machine(asset)}
              <p className="mt-1 text-sm text-text-muted">
                <bdi>{names.company(asset.user)}</bdi> · <bdi>{place(asset)}</bdi>
              </p>
            </li>
          ))}
        </ul>
        {footer && <div className="border-t border-divider p-3">{footer}</div>}
      </div>
    );
  }

  const columns: readonly DataTableColumn<PlantAsset>[] = [
    { key: 'reference', header: t('register.reference'), cell: reference },
    { key: 'machine', header: t('register.machine'), cell: machine },
    {
      key: 'user',
      header: t('register.user'),
      cell: (asset) => <bdi>{names.company(asset.user)}</bdi>,
    },
    { key: 'place', header: t('register.place'), cell: (asset) => <bdi>{place(asset)}</bdi> },
    { key: 'certification', header: t('register.certification'), cell: certification },
  ];
  return (
    <DataTable
      caption={t('register.caption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={rows}
      getRowId={(asset) => asset.id}
      isLoading={isLoading}
      emptyState={empty}
      footer={footer}
    />
  );
}
