import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { termStrings } from './namespace';
import { NoticePage } from './notice-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/notices/$noticeId')({
  component: withNamespace('commercial-terms', termStrings, NoticePage),
});
