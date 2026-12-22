import { useTranslation } from 'react-i18next';
import { ChevronIcon, EmptyState, ErrorState } from '../../components/ui';
import { useSignedInUser } from './session-context';
import { useChooseOrganisation } from './use-choose-organisation';
import { usePageHeading } from './use-page-heading';

/**
 * Which company the screens show. The choice is kept on the server with the session; it never
 * decides what a person may do, which every request checks on its own (L-061).
 */
export function OrganisationChooser() {
  const { t } = useTranslation('auth');
  const user = useSignedInUser();
  const choose = useChooseOrganisation();
  const hasNone = user.organisations.length === 0;
  const heading = usePageHeading(t(hasNone ? 'company.noneTitle' : 'company.title'));

  if (hasNone) {
    return (
      <EmptyState
        title={t('company.noneTitle')}
        description={t('company.noneBody')}
        headingLevel={1}
      />
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <h1 ref={heading} tabIndex={-1} className="text-2xl focus:outline-none">
        {t('company.title')}
      </h1>
      <p className="text-text-muted">{t('company.body')}</p>
      {choose.error && <ErrorState error={choose.error} />}
      <ul className="flex flex-col gap-2">
        {user.organisations.map((organisation) => {
          const isCurrent = organisation.organisationId === user.organisationId;
          const isBusy = choose.isPending && choose.variables === organisation.organisationId;
          return (
            <li key={organisation.organisationId}>
              <button
                type="button"
                className="flex min-h-14 w-full items-center justify-between gap-3 rounded-card border border-card-line bg-surface px-4 py-3 text-start font-medium shadow-elev-1 transition-colors duration-(--dur-fast) ease-out hover:border-text hover:bg-surface-2 focus-visible:border-text focus-visible:bg-surface-2 aria-[current=true]:border-accent aria-disabled:opacity-60"
                aria-current={isCurrent ? 'true' : undefined}
                aria-disabled={choose.isPending ? true : undefined}
                aria-busy={isBusy ? true : undefined}
                onClick={() => {
                  if (!choose.isPending) choose.mutate(organisation.organisationId);
                }}
              >
                <bdi>{organisation.name}</bdi>
                <span className="flex shrink-0 items-center gap-2">
                  {isCurrent && (
                    <span className="text-sm text-accent-text">{t('company.current')}</span>
                  )}
                  <ChevronIcon className="size-5 shrink-0 text-text-muted rtl:-scale-x-100" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
