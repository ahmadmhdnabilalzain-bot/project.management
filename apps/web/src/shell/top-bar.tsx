import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from './language-switch';
import { ProjectSwitcher } from './project-switcher';
import { useProjects } from './projects';
import { UserMenu } from './user-menu';

export function TopBar() {
  const { t } = useTranslation('common');
  const { projects, isLoading, error } = useProjects();
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);

  return (
    <header className="on-dark flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-brand-800 px-4 py-2 text-white">
      <div className="flex items-center gap-4">
        <Link to="/" className="rounded-control text-lg font-semibold">
          {t('appName')}
        </Link>
        <ProjectSwitcher
          projects={projects}
          selectedId={selectedId}
          onSelect={setSelectedId}
          isLoading={isLoading}
          error={error}
        />
      </div>
      <div className="flex items-center gap-3">
        <LanguageSwitch />
        <UserMenu />
      </div>
    </header>
  );
}
