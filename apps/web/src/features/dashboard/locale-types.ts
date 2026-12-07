import type en from '../../locales/en/dashboard.json';

/** Types the `dashboard` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly dashboard: typeof en;
  }
}
