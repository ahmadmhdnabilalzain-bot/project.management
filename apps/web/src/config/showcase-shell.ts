import type { ProductModuleId } from '@pm/contracts';
import type { RouteEntry } from '../app/route-entries';
import type { NavEntry } from '../shell/nav-registry';

/** All the app knows of the showcase: its routes and its menu entries. */
/** One figure an area offers to the project's front page. */
export interface ShowcaseTile {
  readonly key: string;
  readonly moduleId: ProductModuleId;
  readonly path: string;
  readonly title: Readonly<Record<'en' | 'ar', string>>;
  readonly value: number;
  readonly second?: {
    readonly value: number;
    readonly label: Readonly<Record<'en' | 'ar', string>>;
  };
  readonly line: Readonly<Record<'en' | 'ar', string>>;
  readonly tone: 'neutral' | 'danger';
}

export interface ShowcaseShell {
  readonly showcaseRouteEntries: readonly RouteEntry[];
  /** The entries of the areas, for the party looking; none until the project is known. */
  readonly useShowcaseEntries: () => readonly NavEntry[];
  /** What the areas say on the project's front page, to a reader of this party. */
  readonly loadShowcaseTiles: (
    partyType: string,
    companyName: string | undefined,
  ) => Promise<readonly ShowcaseTile[]>;
}
