import type { ComponentType } from 'react';
import type { RouteEntry } from '../app/route-entries';

/** All the app knows of the showcase: its routes and its part of the menu. */
export interface ShowcaseMenuProps {
  readonly isCollapsed: boolean;
  readonly onNavigate?: (() => void) | undefined;
}

export interface ShowcaseShell {
  readonly showcaseRouteEntries: readonly RouteEntry[];
  readonly ShowcaseMenu: ComponentType<ShowcaseMenuProps>;
}
