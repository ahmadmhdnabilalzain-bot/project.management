/**
 * How an area of the showcase presents itself (`docs/design/demo-showcase.md`). An area is one
 * folder here with an `area.ts` that exports `area`; nothing else names it, so two areas never
 * meet in a shared file.
 */
import type { ProductModuleId } from '@pm/contracts';
import type { ComponentType } from 'react';
import type { IconComponent } from '../../components/ui/icons';
import type { Language } from '../../i18n/resources';
import type { MenuIconName } from './menu-icons';
import type { Party } from './party';
import type { Viewer } from './viewer';

export type Words = Readonly<Record<Language, string>>;

export interface PageProps {
  /** The part of the address after the page: a record's id, on its detail page. */
  readonly recordId?: string;
}

export interface AreaPage {
  /** The address: `/projects/<id>/preview/<area>/<slug>`. */
  readonly slug: string;
  readonly title: Words;
  /** Its own in the group, by meaning; the area's icon when left out. */
  readonly icon?: MenuIconName;
  /** Who may see the page; everyone when left out. */
  readonly isFor?: (party: Party) => boolean;
  /** `() => import('./claims-page').then((m) => m.ClaimsPage)`: each page is its own chunk. */
  readonly load: () => Promise<ComponentType<PageProps>>;
}

/** A record of the showcase: `<area>/<page>/<record id>`. */
export interface RecordLink {
  readonly from: LinkedRecord;
  readonly to: LinkedRecord;
}
export interface LinkedRecord {
  readonly ref: string;
  readonly title: Words;
}

export interface Area {
  /** The folder's name, used in the address. */
  readonly id: string;
  /** Position in the menu: lowest first. */
  readonly order: number;
  /** The product module: switched off, the area is gone. */
  readonly moduleId: ProductModuleId;
  readonly icon: IconComponent;
  readonly title: Words;
  readonly pages: readonly AreaPage[];
  /** A menu entry of the product this area stands in for in the demo, by its id. */
  readonly replaces?: string;
  /** Links this area knows of, only those the viewer may see. Shown on both ends. */
  readonly links?: (viewer: Viewer) => Promise<readonly RecordLink[]>;
}

export const defineArea = (area: Area): Area => area;
