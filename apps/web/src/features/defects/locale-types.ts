import type en from '../../locales/en/defects.json';

/** Types the `defects` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly defects: typeof en;
  }
}
