import type en from '../../locales/en/pay-runs.json';

/** Types the `pay-runs` namespace for `t()`. Loaded lazily with its route. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'pay-runs': typeof en;
  }
}
