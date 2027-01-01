import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { hintsStrings } from './namespace';
import { HintSettingsPage } from './settings-page';

export const lazyRoute = createLazyRoute('/ai-hints')({
  component: withNamespace('hints', hintsStrings, HintSettingsPage),
});
