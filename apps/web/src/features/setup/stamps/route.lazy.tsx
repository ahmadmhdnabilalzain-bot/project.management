import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { setupStrings } from '../namespace';
import { stampStrings } from './namespace';
import { StampsPage } from './stamps-page';

export const lazyRoute = createLazyRoute('/set-up/stamps')({
  // The set-up words first: the tabs and the buttons of a dialog are theirs.
  component: withNamespace(
    'setup',
    setupStrings,
    withNamespace('stamps', stampStrings, StampsPage),
  ),
});
