import type en from '../../locales/en/attendance.json';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly attendance: typeof en;
  }
}
