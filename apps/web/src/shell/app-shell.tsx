import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AssistantSlot } from './assistant-slot';
import { SideNav } from './side-nav';
import { TopBar } from './top-bar';

export const MAIN_CONTENT_ID = 'main-content';

/**
 * The frame every authenticated page renders in: skip link, top bar, side
 * navigation and the single `<main>` landmark.
 */
export function AppShell({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation('shell');
  return (
    <div className="flex min-h-[calc(100dvh-var(--banner-block,0px))] flex-col">
      <a
        href={`#${MAIN_CONTENT_ID}`}
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-20 focus:rounded-control focus:bg-raised focus:px-4 focus:py-2 focus:text-text focus:shadow-elev-2"
        onClick={(event) => {
          // A hash link would fight the router; move focus to <main> directly.
          event.preventDefault();
          document.getElementById(MAIN_CONTENT_ID)?.focus();
        }}
      >
        {t('skipToContent')}
      </a>
      <TopBar />
      <div className="flex flex-1 flex-col md:flex-row">
        <SideNav />
        <main
          id={MAIN_CONTENT_ID}
          tabIndex={-1}
          className="min-w-0 flex-1 p-4 focus:outline-none md:px-6 md:py-6 lg:px-8"
        >
          <div className="mx-auto w-full max-w-(--container)">{children}</div>
        </main>
      </div>
      {/* Last in the tab order, after the page. */}
      <AssistantSlot />
    </div>
  );
}
