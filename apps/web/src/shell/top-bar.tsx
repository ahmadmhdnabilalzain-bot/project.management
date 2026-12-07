import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from './language-switch';
import { UserMenu } from './user-menu';

export function TopBar() {
  const { t } = useTranslation('common');
  return (
    <header className="flex items-center justify-between gap-4 bg-brand-800 px-4 py-2 text-white">
      <p className="text-lg font-semibold">{t('appName')}</p>
      <div className="flex items-center gap-3">
        <LanguageSwitch />
        <UserMenu />
      </div>
    </header>
  );
}
