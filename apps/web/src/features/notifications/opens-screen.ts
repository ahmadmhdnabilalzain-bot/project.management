import { useRouter } from '@tanstack/react-router';

/**
 * Whether a link the server gave leads to a screen this build has. A module's records are told of
 * before all its screens exist, and a link to nowhere is worse than none.
 */
export function useOpensScreen(): (path: string) => boolean {
  const router = useRouter();
  return (path) => {
    const [, params, route] = router.getMatchedRoutes(path);
    // `**` holds what no route matched.
    return route !== undefined && params['**'] === undefined;
  };
}
