import { createLazyRoute } from '@tanstack/react-router';
import { InspectionPage } from './inspection-page';
import { asMaterialPage } from './kind';
import { withQualityStrings } from './page-strings';

export const lazyRoute = createLazyRoute('/projects/$projectId/quality/materials/$inspectionId')({
  component: withQualityStrings(asMaterialPage(InspectionPage)),
});
