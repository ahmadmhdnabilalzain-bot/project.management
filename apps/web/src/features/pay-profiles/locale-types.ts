import type en from '../../locales/en/pay-profiles.json';

/** Types the `pay-profiles` namespace for `t()`. Loaded lazily with its route. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'pay-profiles': typeof en;
  }
}
