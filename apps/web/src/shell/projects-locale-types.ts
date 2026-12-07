import type en from '../locales/en/projects.json';

/** Types the `projects` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../i18n/resources' {
  interface LazyNamespaces {
    readonly projects: typeof en;
  }
}
