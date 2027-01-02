import { PLANT_CATEGORIES, type PlantAsset } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import {
  Button,
  buttonStyles,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
} from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useCan } from '../../shell/permissions';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { SearchField } from '../document-control/search-field';
import { AssetDialog } from './asset-dialog';
import { ASSET_PATH, CERTIFICATES_PATH } from './paths';
import { PLANT_PERMISSIONS } from './permissions';
import { usePlantRegister } from './queries';
import { RegisterTable } from './register-table';
import {
  isNarrowed,
  narrow,
  READINESS,
  readinessOf,
  readView,
  type RegisterView,
} from './register-view';

/** The plant on a project: which machines are here, and which may be worked. */
export function RegisterPage() {
  const { t } = useTranslation('plant');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const navigate = useNavigate();
  const can = useCan();
  const [isRegistering, setRegistering] = useState(false);
  const register = usePlantRegister(user, projectId);
  const assets = register.data?.items ?? [];

  // Refused and missing look the same: there is nothing to try again.
  const { error } = register;
  if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
    return <NotFoundPage />;
  }

  const apply = (next: RegisterView) => {
    void navigate({ to: '.', search: readView(next), replace: true });
  };
  const empty = isNarrowed(view) ? (
    <EmptyState
      headingLevel={2}
      title={t('register.noMatchTitle')}
      action={
        <Button
          variant="secondary"
          onClick={() => {
            apply({});
          }}
        >
          {t('views.clear')}
        </Button>
      }
    />
  ) : (
    <EmptyState
      headingLevel={2}
      title={t('register.emptyTitle')}
      description={t('register.emptyBody')}
    />
  );

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          <>
            {can(PLANT_PERMISSIONS.certificates) && (
              <Link
                to={CERTIFICATES_PATH}
                params={{ projectId }}
                className={buttonStyles('secondary')}
              >
                {t('board.title')}
              </Link>
            )}
            {register.data?.mayCreate === true && (
              <Button
                onClick={() => {
                  setRegistering(true);
                }}
              >
                {t('new')}
              </Button>
            )}
          </>
        }
      />
      {register.error ? (
        <ErrorState
          title={t('register.errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      ) : null}
      {(assets.length > 0 || isNarrowed(view)) && (
        <Filters view={view} assets={assets} onApply={apply} />
      )}
      {register.data?.truncated === true && (
        <p className="mb-3 text-sm text-text-muted">{t('register.truncated')}</p>
      )}
      {(!register.error || assets.length > 0) && (
        <RegisterTable
          projectId={projectId}
          rows={narrow(assets, view)}
          isLoading={register.isPending}
          empty={empty}
        />
      )}
      {isRegistering && register.data && (
        <AssetDialog
          projectId={projectId}
          choices={register.data.choices}
          onClose={() => {
            setRegistering(false);
          }}
          onRegistered={(asset) => {
            void navigate({ to: ASSET_PATH, params: { projectId, assetId: asset.id } });
          }}
        />
      )}
    </>
  );
}

function Filters({
  view,
  assets,
  onApply,
}: {
  readonly view: RegisterView;
  readonly assets: readonly PlantAsset[];
  readonly onApply: (next: RegisterView) => void;
}) {
  const { t } = useTranslation('plant');
  const counts = Map.groupBy(assets, (asset) => readinessOf(asset.certification));
  const present = new Set(assets.map((asset) => asset.category));
  return (
    <div className="mb-4 flex flex-col gap-3">
      {/* What needs attention, first: a machine that may not be worked stops a day. */}
      <div role="group" aria-label={t('views.readiness')} className="flex flex-wrap gap-2">
        {READINESS.map((readiness) => (
          <Button
            key={readiness}
            variant="secondary"
            size="sm"
            aria-pressed={view.readiness === readiness}
            className="aria-pressed:border-accent aria-pressed:font-semibold"
            onClick={() => {
              onApply(
                readView({
                  ...view,
                  readiness: view.readiness === readiness ? undefined : readiness,
                }),
              );
            }}
          >
            {t(`views.${readiness}`)} {counts.get(readiness)?.length ?? 0}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SearchField
          label={t('views.search')}
          applied={view.q ?? ''}
          onApply={(q) => {
            onApply(readView({ ...view, q }));
          }}
        />
        <Select
          label={t('views.category')}
          isLabelHidden
          className="min-w-48 max-sm:w-full"
          value={view.category ?? ''}
          placeholder={t('views.allCategories')}
          options={PLANT_CATEGORIES.filter((category) => present.has(category)).map((category) => ({
            value: category,
            label: t(`category.${category}`),
          }))}
          onChange={(event) => {
            onApply(readView({ ...view, category: event.target.value }));
          }}
        />
      </div>
    </div>
  );
}
