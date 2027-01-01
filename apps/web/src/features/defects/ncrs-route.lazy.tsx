import { createLazyRoute } from '@tanstack/react-router';
import { NcrsPage } from './ncrs-page';
import { withDefectStrings } from './page-strings';

export const lazyRoute = createLazyRoute('/projects/$projectId/ncrs')({
  component: withDefectStrings(NcrsPage),
});
