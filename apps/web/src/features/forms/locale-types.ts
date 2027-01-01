import type en from '../../locales/en/forms.json';

/** Types the `forms` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly forms: typeof en;
  }
}
