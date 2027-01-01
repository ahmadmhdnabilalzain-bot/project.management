import ar from './ar.json';
import en from './en.json';

export const stagesStrings = { en, ar };

declare module '../../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-stages': typeof en;
  }
}
