import type { ReactNode } from 'react';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import ar from './locales/ar.json';
import en from './locales/en.json';

declare module '../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-chat': typeof en;
  }
}

export const chatPage = (Page: (props: PageProps) => ReactNode) =>
  withNamespace('showcase-chat', { en, ar }, Page);
