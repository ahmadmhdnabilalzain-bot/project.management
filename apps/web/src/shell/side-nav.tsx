import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

const linkClass =
  'block rounded-md px-3 py-2 hover:bg-surface-muted aria-[current=page]:bg-brand-50 aria-[current=page]:font-semibold aria-[current=page]:text-brand-800';

/** Placeholder navigation: module links are added here as each R1 module lands. */
export function SideNav() {
  const { t } = useTranslation('shell');
  return (
    <nav
      aria-label={t('nav.label')}
      className="border-b border-line bg-surface p-3 md:w-60 md:shrink-0 md:border-b-0 md:border-e"
    >
      <ul className="flex gap-1 md:flex-col">
        <li>
          <Link to="/" className={linkClass} activeOptions={{ exact: true }}>
            {t('nav.dashboard')}
          </Link>
        </li>
        <li>
          <Link to="/status" className={linkClass}>
            {t('nav.status')}
          </Link>
        </li>
      </ul>
      <p className="mt-4 hidden px-3 text-sm text-ink-muted md:block">{t('nav.modulesSoon')}</p>
    </nav>
  );
}
