/** Global route prefix. The web edge forwards `/api/*` unchanged (infra/edge/Caddyfile, Vite proxy). */
export const API_PREFIX = 'api';

/** A route path of `@pm/contracts` (`/v1/...`) as a client reaches it. */
export const servedPath = (path: string): string => `/${API_PREFIX}${path}`;
