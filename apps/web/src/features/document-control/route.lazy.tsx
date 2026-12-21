import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import arDocumentControl from '../../locales/ar/document-control.json';
import enDocumentControl from '../../locales/en/document-control.json';
import { RegisterPage } from './register-page';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/document-control')({
  component: withNamespace(
    'document-control',
    { en: enDocumentControl, ar: arDocumentControl },
    RegisterPage,
  ),
});
