import type { ReactNode } from 'react';
import { Lockup } from '../../components/ui';
import { cx } from '../../components/ui/class-names';
import { LanguageSwitch } from '../../shell/language-switch';
import { ThemeSwitch } from '../../theme/theme-switch';

/**
 * The frame of every screen shown before the app can be: sign-in, signed out, company choice.
 * A `picture` stands beside the content on a wide screen and above it on a narrow one.
 */
export function AuthScreen({
  children,
  picture,
}: {
  readonly children: ReactNode;
  readonly picture?: string;
}) {
  return (
    <div className={cx('flex min-h-dvh flex-col', picture !== undefined && 'lg:flex-row-reverse')}>
      <div className="flex min-w-0 flex-1 flex-col">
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
      {picture !== undefined && (
        <img
          src={picture}
          alt=""
          width={1400}
          height={933}
          className="order-first h-40 w-full object-cover lg:order-none lg:sticky lg:top-0 lg:h-dvh lg:w-1/2"
        />
      )}
    </div>
  );
}
