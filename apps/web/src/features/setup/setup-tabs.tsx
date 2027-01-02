import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useCompanyCan } from '../../shell/company-permissions';

const TABS = [
  { to: '/set-up/companies', label: 'tabs.companies', permission: 'organisation:view' },
  { to: '/set-up/projects', label: 'tabs.projects', permission: 'participant:view' },
  { to: '/set-up/stamps', label: 'tabs.stamps', permission: 'stamp:view' },
] as const;

/** Between the registers of set-up. */
export function SetupTabs() {
  const { t } = useTranslation('setup');
  const can = useCompanyCan();
  return (
    <nav aria-label={t('tabs.label')} className="mb-4 flex gap-4 border-b border-divider">
      {TABS.filter((tab) => can(tab.permission)).map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          className="inline-flex min-h-11 items-center border-b-2 border-transparent text-text-muted aria-[current=page]:border-ink aria-[current=page]:text-ink"
        >
          {t(tab.label)}
        </Link>
      ))}
    </nav>
  );
}
