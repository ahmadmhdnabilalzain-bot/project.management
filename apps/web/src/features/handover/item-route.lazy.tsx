import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ItemPage } from './item-page';
import { handoverStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/handover/items/$itemId')({
  component: withNamespace('handover', handoverStrings, ItemPage),
});
