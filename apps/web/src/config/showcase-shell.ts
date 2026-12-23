import type { RouteEntry } from '../app/route-entries';
import type { NavEntry } from '../shell/nav-registry';

/** All the app knows of the showcase: its routes and its menu entries. */
export interface ShowcaseShell {
  readonly showcaseRouteEntries: readonly RouteEntry[];
  /** The entries of the areas, for the party looking; none until the project is known. */
  readonly useShowcaseEntries: () => readonly NavEntry[];
}
