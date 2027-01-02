import type en from '../../locales/en/budget.json';

/** Types the `budget` namespace for `t()`. Loaded lazily with its route. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly budget: typeof en;
  }
}
