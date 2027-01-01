import { createLazyRoute } from '@tanstack/react-router';
import { NcrPage } from './ncr-page';
import { withDefectStrings } from './page-strings';

export const lazyRoute = createLazyRoute('/projects/$projectId/ncrs/$ncrId')({
  component: withDefectStrings(NcrPage),
});
