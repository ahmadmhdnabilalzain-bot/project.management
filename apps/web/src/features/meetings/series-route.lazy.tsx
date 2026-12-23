import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { SeriesPage } from './meetings-page';
import { meetingStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/meeting-series/$seriesId')({
  component: withNamespace('meetings', meetingStrings, SeriesPage),
});
