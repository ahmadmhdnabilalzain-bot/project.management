import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { responsibilityStrings } from './namespace';
import { ResponsibilityPage } from './responsibility-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/responsibility')({
  component: withNamespace('responsibility', responsibilityStrings, ResponsibilityPage),
});
