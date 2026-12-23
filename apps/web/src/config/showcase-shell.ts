import type { ComponentType } from 'react';
import type { RouteEntry } from '../app/route-entries';

/** All the app knows of the showcase: its routes, its part of the menu and its panel on a submittal. */
export interface ShowcaseMenuProps {
  readonly isCollapsed: boolean;
  readonly onNavigate?: (() => void) | undefined;
}

/** The submittal whose review page is open: its number, when it has one, and its title. */
export interface SubmittalPanelProps {
  readonly reference: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
}

export interface ShowcaseShell {
  readonly showcaseRouteEntries: readonly RouteEntry[];
  readonly ShowcaseMenu: ComponentType<ShowcaseMenuProps>;
  readonly ShowcaseSubmittalPanel: ComponentType<SubmittalPanelProps>;
}
