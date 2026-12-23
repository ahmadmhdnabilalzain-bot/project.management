import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { showcaseStrings } from './locales';
import { PreviewPage } from './preview-page';

export const Route = createLazyRoute('/projects/$projectId/preview/$')({
  component: withNamespace('showcase', showcaseStrings, PreviewPage),
});
