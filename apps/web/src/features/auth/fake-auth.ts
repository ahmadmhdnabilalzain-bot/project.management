import { User } from 'oidc-client-ts';
import type { AuthContextProps } from 'react-oidc-context';
import { vi } from 'vitest';

export interface FakeAuth {
  readonly value: AuthContextProps;
  readonly signinRedirect: ReturnType<typeof vi.fn>;
  readonly signoutRedirect: ReturnType<typeof vi.fn>;
}

interface FakeAuthOptions {
  readonly isAuthenticated?: boolean;
  readonly isLoading?: boolean;
  readonly error?: Error;
  readonly name?: string;
}

/**
 * A stand-in for the object `useAuth()` returns. The real provider talks to Keycloak;
 * tests exercise our code, not the library, so only the members we use are real.
 */
export function fakeAuth({
  isAuthenticated = true,
  isLoading = false,
  error,
  name = 'Dev User',
}: FakeAuthOptions = {}): FakeAuth {
  const signinRedirect = vi.fn().mockResolvedValue(undefined);
  const signoutRedirect = vi.fn().mockResolvedValue(undefined);
  const user = isAuthenticated
    ? new User({
        access_token: 'unused-test-token',
        token_type: 'Bearer',
        profile: {
          sub: 'user-1',
          iss: 'test',
          aud: 'pm-web',
          exp: 0,
          iat: 0,
          name,
          preferred_username: 'dev.user',
        },
      })
    : undefined;
  const value = {
    user,
    isAuthenticated,
    isLoading,
    error,
    activeNavigator: undefined,
    signinRedirect,
    signoutRedirect,
  } as unknown as AuthContextProps; // Test double: the library's full surface is not needed here.
  return { value, signinRedirect, signoutRedirect };
}
