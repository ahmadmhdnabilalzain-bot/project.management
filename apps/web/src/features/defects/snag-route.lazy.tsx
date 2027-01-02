import { createLazyRoute } from '@tanstack/react-router';
import { withDefectStrings } from './page-strings';
import { SnagPage } from './snag-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/snags/$snagId')({
  component: withDefectStrings(SnagPage),
});
