import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { PRODUCT_DESCRIPTOR, PRODUCT_NAME } from '../brand';
import { Wordmark } from '../components/ui';
import { useLanguage } from '../i18n/use-language';
import { ThemeSwitch } from '../theme/theme-switch';
import { LanguageSwitch } from './language-switch';
import { ProjectSwitcher } from './project-switcher';
import { useProjects } from './projects';
import { UserMenu } from './user-menu';

export function TopBar() {
  const language = useLanguage();
  const { projects, isLoading, error } = useProjects();
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-divider bg-canvas px-4 py-2 text-text">
      <div className="flex items-center gap-4">
        <Link
          to="/"
          aria-label={PRODUCT_NAME[language]}
          className="flex min-h-11 items-center gap-3 rounded-control"
        >
          <Wordmark />
          <span className="border-s border-divider-strong ps-3 text-sm text-text-muted max-sm:hidden">
            {PRODUCT_DESCRIPTOR[language]}
          </span>
        </Link>
        <ProjectSwitcher
          projects={projects}
          selectedId={selectedId}
          onSelect={setSelectedId}
          isLoading={isLoading}
          error={error}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <ThemeSwitch />
        <LanguageSwitch />
        <UserMenu />
      </div>
    </header>
  );
}
