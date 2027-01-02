import type en from '../../locales/en/phone.json';

/** Types the `phone` namespace for `t()`. Loaded lazily with the account menu's entry. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly phone: typeof en;
  }
}
