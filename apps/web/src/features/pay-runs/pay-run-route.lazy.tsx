import { createLazyRoute } from '@tanstack/react-router';
import arStrings from '../../locales/ar/pay-runs.json';
import enStrings from '../../locales/en/pay-runs.json';
import { withNamespace } from '../../i18n/lazy-namespace';
import { PayRunPage } from './pay-run-page';
import { PAY_RUNS_PATH } from './paths';

export const lazyRoute = createLazyRoute(PAY_RUNS_PATH)({
  component: withNamespace('pay-runs', { en: enStrings, ar: arStrings }, PayRunPage),
});
