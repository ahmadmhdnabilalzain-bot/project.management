import type en from '../../locales/en/progress.json';

/** Types the `progress` namespace for `t()`. Loaded lazily with its route. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly progress: typeof en;
  }
}
