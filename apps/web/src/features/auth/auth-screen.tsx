import type { ReactNode } from 'react';
import { Lockup } from '../../components/ui';
import { LanguageSwitch } from '../../shell/language-switch';
import { ThemeSwitch } from '../../theme/theme-switch';

/** The frame of every screen shown before the app can be: sign-in, signed out, company choice. */
export function AuthScreen({ children }: { readonly children: ReactNode }) {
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
        <Lockup className="mb-6 text-[1.75rem]" />
        {children}
      </main>
    </div>
  );
}
