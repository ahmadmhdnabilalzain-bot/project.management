/**
 * The lazy file of each page of this feature, behind the one dynamic import of `route-entry.ts`.
 * The first load then carries one loader and one list of files to fetch ahead, not one per page.
 */
export const pageLoaders = {
  people: () => import('./people-route.lazy'),
  person: () => import('./person-route.lazy'),
  papers: () => import('./papers-route.lazy'),
  cases: () => import('./cases-route.lazy'),
  case: () => import('./case-route.lazy'),
  expiry: () => import('./expiry-route.lazy'),
};

export type CompanyPage = keyof typeof pageLoaders;
