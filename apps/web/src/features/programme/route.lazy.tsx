import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import arProgramme from '../../locales/ar/programme.json';
import enProgramme from '../../locales/en/programme.json';
import { ProgrammePage } from './programme-page';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/programme')({
  component: withNamespace('programme', { en: enProgramme, ar: arProgramme }, ProgrammePage),
});
