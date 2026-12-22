import type { ReactNode } from 'react';
import { PRODUCT_DESCRIPTOR } from '../../brand';
import { Wordmark } from '../../components/ui';
import { useLanguage } from '../../i18n/use-language';
import { LanguageSwitch } from '../../shell/language-switch';
import { ThemeSwitch } from '../../theme/theme-switch';

/** The frame of every screen shown before the app can be: sign-in, signed out, company choice. */
export function AuthScreen({ children }: { readonly children: ReactNode }) {
  const language = useLanguage();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center justify-end gap-3 p-4">
        <ThemeSwitch />
        <LanguageSwitch />
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 p-4 focus:outline-none sm:pt-16"
      >
        <div className="mb-6 flex items-center gap-3">
          <Wordmark className="h-6" />
          <span className="border-s border-divider-strong ps-3 text-sm text-text-muted">
            {PRODUCT_DESCRIPTOR[language]}
          </span>
        </div>
        {children}
      </main>
    </div>
  );
}
