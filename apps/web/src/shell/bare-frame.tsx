import type { ReactNode } from 'react';
import { PRODUCT_NAME } from '../brand';
import { Wordmark } from '../components/ui';
import { useLanguage } from '../i18n/use-language';
import { MAIN_CONTENT_ID } from './app-shell';
import { LanguageSwitch } from './language-switch';
import { UserMenu } from './user-menu';

/**
 * The frame for a signed-in user when the full shell cannot be built: no navigation or project
 * switcher, but the language can still be changed and the user can still sign out.
 */
export function BareFrame({ children }: { readonly children: ReactNode }) {
  const language = useLanguage();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-divider bg-canvas px-4 py-2 text-text">
        <Wordmark aria-label={PRODUCT_NAME[language]} />
        <div className="flex flex-wrap items-center gap-3">
          <LanguageSwitch />
          <UserMenu />
        </div>
      </header>
      <main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className="w-full flex-1 p-4 focus:outline-none md:p-8"
      >
        <div className="mx-auto w-full max-w-(--container)">{children}</div>
      </main>
    </div>
  );
}
