import { createLazyRoute } from '@tanstack/react-router';
import { InspectionsPage } from './inspections-page';
import { asMaterialPage } from './kind';
import { withQualityStrings } from './page-strings';

export const lazyRoute = createLazyRoute('/projects/$projectId/quality/materials')({
  component: withQualityStrings(asMaterialPage(InspectionsPage)),
});
