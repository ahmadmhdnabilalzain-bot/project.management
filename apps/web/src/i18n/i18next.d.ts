import type { LazyNamespaces, resources } from './resources';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    // English is the source of truth: missing or misspelt keys fail typecheck.
    resources: (typeof resources)['en'] & LazyNamespaces;
  }
}
