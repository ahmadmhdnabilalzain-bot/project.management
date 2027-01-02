import { createContext, useContext, type ReactNode } from 'react';
import type { StepUpLevel, StepUpRequests } from './step-up-requests';

/** What sign-in needs from the browser. Injected so that tests never leave the page. */
export interface AuthPlatform {
  /** Path prefix of the API, e.g. `/api`. */
  readonly apiBasePath: string;
  /** A full page load: sign-in and sign-out leave the single-page app on purpose. */
  readonly assign: (url: string) => void;
  /** Remembers that sign-in was just started (see `redirect-guard.ts`). */
  readonly storage: Storage;
  /** The sign-in service shows one card per person, which is their choice of party. */
  readonly hasSignInCards?: boolean;
  /** Actions waiting for a fresh sign-in. */
  readonly stepUp: StepUpRequests;
}

const AuthPlatformContext = createContext<AuthPlatform | undefined>(undefined);

export function AuthPlatformProvider({
  platform,
  children,
}: {
  readonly platform: AuthPlatform;
  readonly children: ReactNode;
}) {
  return <AuthPlatformContext.Provider value={platform}>{children}</AuthPlatformContext.Provider>;
}

export function useAuthPlatform(): AuthPlatform {
  const platform = useContext(AuthPlatformContext);
  if (!platform) throw new Error('useAuthPlatform must be used inside <AuthPlatformProvider>.');
  return platform;
}

/**
 * Where sign-in starts. The server keeps `returnTo` and brings the browser back there.
 * `isFresh`: the provider asks for the password even if it still remembers somebody.
 */
export function loginUrl(
  apiBasePath: string,
  returnTo: string,
  { isFresh = false }: { readonly isFresh?: boolean } = {},
): string {
  const url = `${apiBasePath}/auth/login?return_to=${encodeURIComponent(returnTo)}`;
  return isFresh ? `${url}&fresh=1` : url;
}

/** Where a fresh sign-in for a held-back action starts. */
export function stepUpUrl(apiBasePath: string, level: StepUpLevel, returnTo: string): string {
  return `${apiBasePath}/auth/step-up?acr=${level}&return_to=${encodeURIComponent(returnTo)}`;
}
