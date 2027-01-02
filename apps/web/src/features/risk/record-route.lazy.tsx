import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { riskStrings } from './namespace';
import { RiskPage } from './risk-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/risks/$riskId')({
  component: withNamespace('risks', riskStrings, RiskPage),
});
