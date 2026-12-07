import type { UserManager } from 'oidc-client-ts';
import type { ReactNode } from 'react';
import { AuthProvider } from 'react-oidc-context';
import type { AppRouter } from '../../app/router';
import { returnToFromState } from './return-to';

/**
 * Sign-in layer: owns the OIDC session. Kept separate from {@link AppServices} so tests
 * can swap it for a fake `AuthContext` without touching the rest of the wiring.
 */
export function AuthBoundary({
  userManager,
  router,
  children,
}: {
  readonly userManager: UserManager;
  readonly router: AppRouter;
  readonly children: ReactNode;
}) {
  return (
    <AuthProvider
      userManager={userManager}
      onSigninCallback={(user) => {
        // Drop `?code&state` from the URL and go back to where the user was heading.
        router.history.replace(returnToFromState(user?.state));
      }}
    >
      {children}
    </AuthProvider>
  );
}
