import { useNavigate } from '@tanstack/react-router';
import { Suspense, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useDismissible } from '../components/ui';
import { useChooseOrganisation } from '../features/auth/use-choose-organisation';
import { useSession } from '../features/auth/use-session';
import { ThemeSwitch } from '../theme/theme-switch';
import { Avatar } from './avatar';
import { lazyPart } from './lazy-part';
import { useShownProject } from './projects';
import { SelectedMark } from './selected-mark';

const PhoneMenuEntry = lazyPart<object>(
  () => import('../features/phone').then((module) => module.PhoneMenuEntry),
  () => null,
);

/** Disclosure-style account menu: a button that reveals the company and "Sign out". Escape and outside clicks close it. */
export function UserMenu() {
  const { t } = useTranslation(['shell', 'auth']);
  const { displayName, fullName, companies, organisationId, signOut, hasSignOutFailed } =
    useSession();
  const navigate = useNavigate();
  // A project belongs to the company that was shown, so leave it after switching.
  const choose = useChooseOrganisation(() => void navigate({ to: '/' }));
  const { isOpen, toggle, containerRef, triggerRef } = useDismissible();
  const panelId = useId();
  // On a project the company is the project's own, whichever one is chosen.
  const shownId = useShownProject()?.organisationId ?? organisationId;
  const companyName = companies.find((company) => company.organisationId === shownId)?.name;

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        className="flex min-h-11 items-center gap-2 rounded-control px-3 py-1.5 text-sm font-medium text-text transition-colors duration-(--dur-fast) ease-out hover:bg-surface-2 md:min-h-9"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={t('userMenu.label', { name: displayName })}
        onClick={toggle}
      >
        <Avatar name={fullName} />
        <span className="max-lg:hidden">
          <bdi>{displayName}</bdi>
        </span>
      </button>
      {isOpen && (
        <div
          id={panelId}
          className="absolute end-0 top-full z-10 mt-1 w-72 rounded-panel border border-card-line bg-raised p-1 text-text shadow-elev-2 max-md:fixed max-md:inset-x-4 max-md:top-auto max-md:w-auto"
        >
          <p className="px-3 pt-2 text-sm font-medium lg:hidden">
            <bdi>{displayName}</bdi>
          </p>
          {companies.length > 1 ? (
            <div
              role="group"
              aria-label={t('userMenu.company')}
              className="border-b border-divider"
            >
              <p className="px-3 pt-2 text-xs text-text-muted">{t('userMenu.company')}</p>
              <ul className="py-1">
                {companies.map((company) => (
                  <li key={company.organisationId}>
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-control px-3 py-2 text-start hover:bg-surface-2 aria-[current=true]:bg-accent-soft aria-[current=true]:text-accent-text md:min-h-9"
                      aria-current={company.organisationId === shownId ? 'true' : undefined}
                      onClick={() => {
                        if (choose.isPending) return;
                        if (company.organisationId !== organisationId) {
                          choose.mutate(company.organisationId);
                        } else if (company.organisationId !== shownId) {
                          void navigate({ to: '/' });
                        }
                      }}
                    >
                      <bdi>{company.name}</bdi>
                      <SelectedMark isSelected={company.organisationId === shownId} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            companyName && (
              <p className="border-b border-divider px-3 py-2 text-xs text-text-muted">
                <bdi>{companyName}</bdi>
              </p>
            )
          )}
          {(hasSignOutFailed || choose.error) && (
            <p role="alert" className="max-w-56 px-3 py-2 text-sm text-critical">
              {hasSignOutFailed ? t('signOutFailed', { ns: 'auth' }) : t('userMenu.companyFailed')}
            </p>
          )}
          <div className="flex flex-col gap-2 border-b border-divider px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-text-muted">{t('userMenu.theme')}</span>
              <ThemeSwitch />
            </div>
          </div>
          <Suspense fallback={null}>
            <PhoneMenuEntry />
          </Suspense>
          <button
            type="button"
            className="min-h-11 w-full rounded-control px-3 py-2 text-start hover:bg-surface-2 md:min-h-9"
            onClick={signOut}
          >
            {t('userMenu.signOut')}
          </button>
        </div>
      )}
    </div>
  );
}
