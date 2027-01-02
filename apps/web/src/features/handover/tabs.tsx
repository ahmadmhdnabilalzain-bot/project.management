import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { CERTIFICATES_PATH, HANDOVER_PATH, ITEMS_PATH } from './paths';

const TABS = [
  ['readiness', HANDOVER_PATH],
  ['package', ITEMS_PATH],
  ['certificates', CERTIFICATES_PATH],
] as const;

export function HandoverTabs({
  projectId,
  current,
}: {
  readonly projectId: string;
  readonly current: (typeof TABS)[number][0];
}) {
  const { t } = useTranslation('handover');
  return (
    <nav aria-label={t('views')} className="mb-4 flex flex-wrap gap-1">
      {TABS.map(([name, to]) => (
        <Link
          key={name}
          to={to}
          params={{ projectId }}
          aria-current={current === name ? 'page' : undefined}
          className={`inline-flex min-h-11 items-center border-b-2 px-3 font-medium ${
            current === name
              ? 'border-accent text-text'
              : 'border-transparent text-text-muted hover:text-text'
          }`}
        >
          {t(`tab.${name}`)}
        </Link>
      ))}
    </nav>
  );
}
