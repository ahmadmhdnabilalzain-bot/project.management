import type en from '../../locales/en/project-stage.json';

/** Types the `project-stage` namespace for `t()`. Loaded with the pages that show the stage. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'project-stage': typeof en;
  }
}
