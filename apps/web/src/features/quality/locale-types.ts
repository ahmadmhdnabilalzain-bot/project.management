import type en from '../../locales/en/quality.json';

/** Types the `quality` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly quality: typeof en;
  }
}
