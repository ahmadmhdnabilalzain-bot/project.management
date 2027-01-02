import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ItemsPage } from './items-page';
import { handoverStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/handover/items')({
  component: withNamespace('handover', handoverStrings, ItemsPage),
});
