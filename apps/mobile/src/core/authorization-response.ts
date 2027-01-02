import { WrongAddressError } from './session';

/**
 * The code of the sign-in page's answer. It must say it comes from the issuer that was asked
 * (RFC 9207): a false sign-in server that passes the person on to a true one would otherwise be
 * handed the true one's code, with the verifier that redeems it.
 */
export function codeFrom(
  params: Readonly<Record<string, string | undefined>>,
  issuer: string,
): string {
  const { code, iss } = params;
  if (iss !== issuer || code === undefined) throw new WrongAddressError();
  return code;
}
