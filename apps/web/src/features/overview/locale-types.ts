import type en from '../../locales/en/overview.json';

/** Types the `overview` namespace for `t()`. Loaded lazily with the front page of a project. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly overview: typeof en;
  }
}
