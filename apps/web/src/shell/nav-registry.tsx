import type { ProductModuleId } from '@pm/contracts';
import { createContext, useContext, type ReactNode } from 'react';
import type { IconComponent } from '../components/ui';
import type { ParseKeys } from 'i18next';
import type { Language } from '../i18n/resources';

/** A label an area carries itself, so its words stay out of the first download's locale files. */
export type NavLabel = Readonly<Record<Language, string>>;

/**
 * A heading of the menu that opens and closes. An area declares it once
 * (`const MONEY: NavGroup = { id: 'money', order: 200, label: { en: 'Money', ar: 'المالية' } };`)
 * and gives it to each of its entries as `group`.
 */
export interface NavGroup {
  /** Unique and stable: what was opened is remembered under it. */
  readonly id: string;
  /** Lower numbers come first. */
  readonly order: number;
  readonly label: NavLabel;
  /** Shown before the heading. */
  readonly icon?: IconComponent;
}

/**
 * One side-navigation entry. A feature module describes its own entry and never edits the
 * layout: it exports `navEntry` from `features/<name>/nav-entry.ts` and `app/navigation.ts`
 * picks it up. Keep that file free of page imports so the page stays in its lazy chunk.
 */
interface NavEntryBase {
  /** Unique and stable, e.g. `rfis`. */
  readonly id: string;
  /** The product module of the page: switched off, the entry is not shown. */
  readonly moduleId: ProductModuleId;
  /** The group the entry stands in; without one it stands at the top of the menu. */
  readonly group?: NavGroup;
  readonly icon: IconComponent;
  /** Where the entry links. A plain path: feature routes are registered from route entries, so the router has no static list of paths to type against. */
  readonly to: string;
  /**
   * Permission name from the catalogue in spec 01 §3.3, e.g. `rfi:read`, or several of which one
   * is enough. Omit for an entry everyone sees.
   */
  readonly requiredPermission?: string | readonly string[];
  /** A permission held in the company itself, for a page outside any project. */
  readonly companyPermission?: string;
  /** Lower numbers come first; ties sort by `id`. */
  readonly order: number;
  /** Match the route exactly for the current-page marker (needed for `/`). */
  readonly isExact?: boolean;
  /** For an app entry: where it leads from inside a project, written with `$projectId`. */
  readonly projectTo?: string;
  /** The entry this one stands in for: that one is not shown beside it. */
  readonly replaces?: string;
}

/**
 * `'app'` is a page outside any project (`/`, `/status`). `'project'` is a page under
 * `/projects/$projectId/`: write `to` with the literal `$projectId` (for example
 * `/projects/$projectId/rfis`). The navigation fills in the project the URL names and shows a
 * project entry only while the user is inside a project.
 */
export type NavEntry = NavEntryBase &
  (
    | {
        /**
         * Key of the visible label in the `shell` namespace (add `nav.<id>` to the shell locale
         * files). It must be eagerly loaded: the menu renders before any feature loads.
         */
        readonly labelKey: ParseKeys<'shell'>;
        readonly label?: never;
      }
    | { readonly label: NavLabel; readonly labelKey?: never }
  ) &
  (
    | {
        readonly scope: 'app';
      }
    | {
        readonly scope: 'project';
        /** One line saying what the section is for. */
        readonly descriptionKey?: ParseKeys<'shell'>;
        /** A tool over the other sections, not one of its own: shown only when one of them is. */
        readonly needsSection?: boolean;
      }
  );

/** Sort slots: home first, feature modules in between, system pages last. */
export const NAV_ORDER = { home: 0, module: 100, system: 1000 } as const;

export interface NavRegistry {
  readonly register: (entry: NavEntry) => void;
  /** Every registered entry in display order. Permission filtering happens where it is rendered. */
  readonly entries: () => readonly NavEntry[];
}

export function createNavRegistry(initial: readonly NavEntry[] = []): NavRegistry {
  const byId = new Map<string, NavEntry>();
  const register = (entry: NavEntry): void => {
    if (byId.has(entry.id)) throw new Error(`Navigation entry "${entry.id}" is registered twice.`);
    byId.set(entry.id, entry);
  };
  initial.forEach(register);
  return {
    register,
    entries: () => [...byId.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
  };
}

const NavRegistryContext = createContext<NavRegistry>(createNavRegistry());

export function NavRegistryProvider({
  registry,
  children,
}: {
  readonly registry: NavRegistry;
  readonly children: ReactNode;
}) {
  return <NavRegistryContext.Provider value={registry}>{children}</NavRegistryContext.Provider>;
}

export function useNavRegistry(): NavRegistry {
  return useContext(NavRegistryContext);
}
