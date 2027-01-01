import type en from '../../locales/en/payment-claims.json';

/** Types the `payment-claims` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'payment-claims': typeof en;
  }
}
