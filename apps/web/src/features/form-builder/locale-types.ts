import type en from '../../locales/en/form-builder.json';

/** Types the `formBuilder` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly formBuilder: typeof en;
  }
}
