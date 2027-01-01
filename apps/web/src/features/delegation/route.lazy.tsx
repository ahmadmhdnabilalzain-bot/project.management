import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { DelegationPage } from './delegation-page';
import { delegationStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/delegation')({
  component: withNamespace('delegation', delegationStrings, DelegationPage),
});
