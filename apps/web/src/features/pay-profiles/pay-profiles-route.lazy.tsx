import { createLazyRoute } from '@tanstack/react-router';
import arStrings from '../../locales/ar/pay-profiles.json';
import enStrings from '../../locales/en/pay-profiles.json';
import { withNamespace } from '../../i18n/lazy-namespace';
import { PayProfilesPage } from './pay-profiles-page';
import { PAY_PROFILES_PATH } from './paths';

export const lazyRoute = createLazyRoute(PAY_PROFILES_PATH)({
  component: withNamespace('pay-profiles', { en: enStrings, ar: arStrings }, PayProfilesPage),
});
