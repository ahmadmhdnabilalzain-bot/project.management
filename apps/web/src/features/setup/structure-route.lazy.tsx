import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { setupStrings } from './namespace';
import { StructurePage } from './structure-page';

export const lazyRoute = createLazyRoute('/set-up/projects/$projectId/structure')({
  component: withNamespace('setup', setupStrings, StructurePage),
});
