import type { RouteEntry } from '../../app/route-entries';
import type { CompanyPage } from './page-loaders';

const entry = (id: string, path: string, page: CompanyPage): RouteEntry => ({
  id,
  moduleId: 'staff-documents',
  scope: 'app',
  path,
  load: async () => {
    const { pageLoaders } = await import('./page-loaders');
    return (await pageLoaders[page]()).lazyRoute;
  },
});

/** The pages load on demand. The paths are those of `paths.ts`; an entry imports types only. */
export const routeEntry: readonly RouteEntry[] = [
  entry('company-people', '/company/people', 'people'),
  entry('company-person', '/company/people/$personId', 'person'),
  entry('company-papers', '/company/papers', 'papers'),
  entry('company-pro-cases', '/company/pro-cases', 'cases'),
  entry('company-pro-case', '/company/pro-cases/$caseId', 'case'),
  entry('company-expiry', '/company/expiry', 'expiry'),
];
