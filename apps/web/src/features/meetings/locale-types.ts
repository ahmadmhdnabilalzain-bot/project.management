import type en from '../../locales/en/meetings.json';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly meetings: typeof en;
  }
}
