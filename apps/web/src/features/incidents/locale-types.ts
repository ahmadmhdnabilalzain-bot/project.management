import type en from '../../locales/en/incidents.json';

/** Types the `incidents` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly incidents: typeof en;
  }
}
