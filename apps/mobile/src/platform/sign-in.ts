import * as AuthSession from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { codeFrom } from '../core/authorization-response';
import type { Installation } from '../core/installation';

/** Closes the window the sign-in page returned to; only a browser needs it. */
export function finishSignInWindow(): void {
  WebBrowser.maybeCompleteAuthSession();
}

/** Registered in the realm, letter for letter. */
const redirectUri = (): string =>
  Platform.OS === 'web' ? `${window.location.origin}/callback` : 'com.mubinflow.projects:/callback';

/**
 * Authorization code with PKCE in the system browser (RFC 8252). The app never sees the password.
 * `null` when the person closed the page or the provider said no.
 */
export async function askForCode(
  installation: Installation,
): Promise<{ code: string; codeVerifier: string; redirectUri: string } | null> {
  const uri = redirectUri();
  const request = new AuthSession.AuthRequest({
    clientId: installation.clientId,
    redirectUri: uri,
    scopes: ['openid', 'offline_access'],
    usePKCE: true,
    // The password is asked every time: a browser that is still signed in must neither sign the
    // next person in as the previous one nor, since a sign-in opens the app without the phone's
    // lock, open it for whoever holds the phone.
    prompt: AuthSession.Prompt.Login,
  });
  const result = await request.promptAsync({
    authorizationEndpoint: `${installation.issuer}/protocol/openid-connect/auth`,
  });
  if (result.type !== 'success' || request.codeVerifier === undefined) return null;
  const code = codeFrom(result.params, installation.issuer);
  return { code, codeVerifier: request.codeVerifier, redirectUri: uri };
}
