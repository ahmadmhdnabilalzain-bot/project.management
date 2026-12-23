import { createLazyRoute, Navigate } from '@tanstack/react-router';

/** The menu's address: it marks the entry on every set-up page, and leads to the first one. */
export const lazyRoute = createLazyRoute('/set-up')({
  component: () => <Navigate to="/set-up/companies" replace />,
});
