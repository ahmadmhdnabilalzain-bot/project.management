import { useTranslation } from 'react-i18next';
import { useDeploymentProfile } from '../config/deployment-profile';

/**
 * Permanent notice on every screen of a demo deployment. It renders nothing in
 * any other profile, and it has no dismiss control on purpose: a demo must never
 * be mistaken for a system that holds real data.
 */
export function DemoBanner() {
  const { t } = useTranslation('common');
  const profile = useDeploymentProfile();
  if (profile !== 'demo') return null;
  return (
    <aside
      data-demo-banner
      aria-label={t('demoBanner.label')}
      className="sticky top-0 z-30 flex min-h-8 items-center justify-center border-b border-attention-line bg-attention-tint px-4 py-1 text-center text-sm font-medium text-attention"
    >
      {t('demoBanner.text')}
    </aside>
  );
}
