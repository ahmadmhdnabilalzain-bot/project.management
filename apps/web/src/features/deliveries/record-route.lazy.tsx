import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { DeliveryPage } from './delivery-page';
import { deliveryStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/deliveries/$deliveryId')({
  component: withNamespace('deliveries', deliveryStrings, DeliveryPage),
});
