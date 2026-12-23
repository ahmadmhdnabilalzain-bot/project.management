import type { ProductModuleId } from '@pm/contracts';
import type { ComponentType } from 'react';
import type { RouteEntry } from '../app/route-entries';
import type { NavEntry } from '../shell/nav-registry';

/** The submittal whose review page is open: its number, when it has one, and its title. */
export interface SubmittalPanelProps {
  readonly reference: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  /** The revision that is open. The first one sent is 1. */
  readonly revisionNo: number;
}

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

/** All the app knows of the showcase: its routes, its menu entries and its panel on a submittal. */
export interface ShowcaseShell {
  readonly showcaseRouteEntries: readonly RouteEntry[];
  /** The entries of the areas, for the party looking; none until the project is known. */
  readonly useShowcaseEntries: () => readonly NavEntry[];
  readonly ShowcaseSubmittalPanel: ComponentType<SubmittalPanelProps>;
  /** The actions of meetings that wait for the person, on the home and in My Work. */
  readonly ShowcaseMyTasks: ComponentType;
  /** What the areas say on the project's front page, to a reader of this party. */
  readonly loadShowcaseTiles: (
    partyType: string,
    companyName: string | undefined,
  ) => Promise<readonly ShowcaseTile[]>;
}
