import { createLazyRoute } from '@tanstack/react-router';
import { StatusPage } from './status-page';
import { withNamespace } from '../../i18n/lazy-namespace';
import arStatus from '../../locales/ar/status.json';
import enStatus from '../../locales/en/status.json';

export const lazyRoute = createLazyRoute('/status')({
  component: withNamespace('status', { en: enStatus, ar: arStatus }, StatusPage),
});
