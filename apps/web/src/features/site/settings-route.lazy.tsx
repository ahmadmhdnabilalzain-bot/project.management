import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { siteStrings } from './namespace';
import { SettingsPage } from './settings-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/site/settings')({
  component: withNamespace('site', siteStrings, SettingsPage),
});
