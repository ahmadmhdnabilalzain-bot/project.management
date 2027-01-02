import { mobileInstallationSchema, type MobileInstallation } from '@pm/contracts';
import type { Fetch } from './ports';
import { isSafeUrl } from './safe-url';

/** An installation the person has confirmed. Everything kept on the phone belongs to one. */
export interface Installation extends MobileInstallation {
  /** Scheme, host and port: the only place this phone sends this installation's token. */
  readonly origin: string;
}

export type ConnectProblem = 'address' | 'unreachable' | 'no-phones' | 'insecure' | 'outdated';

export class ConnectError extends Error {
  constructor(readonly problem: ConnectProblem) {
    super(`Cannot connect: ${problem}`);
    this.name = 'ConnectError';
  }
}

/** What a person types or scans, as an origin. */
export function originOf(input: string): string {
  const typed = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw new ConnectError('address');
  }
  if (url.username !== '' || url.password !== '') throw new ConnectError('address');
  if (!isSafeUrl(url)) throw new ConnectError('insecure');
  return url.origin;
}

/** Longer than any address, shorter than what a code can hold. */
const LONGEST_SCAN = 2000;

/**
 * What the camera read, as an origin. A code the person did not type is taken only when it is a whole
 * web address; the person still confirms the host before anything is kept.
 */
export function addressFromScan(data: string): string {
  const read = data.trim();
  if (read.length > LONGEST_SCAN || !/^https?:\/\//i.test(read)) throw new ConnectError('address');
  return originOf(read);
}

function versionBelow(version: string, minimum: string): boolean {
  const parts = (text: string) => text.split('.').map(Number);
  const [mine, theirs] = [parts(version), parts(minimum)];
  for (let index = 0; index < 3; index += 1) {
    const difference = (mine[index] ?? 0) - (theirs[index] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
}

export async function discover(
  fetch: Fetch,
  address: string,
  appVersion: string,
): Promise<Installation> {
  const origin = originOf(address);
  let response: Response;
  try {
    // A redirect could send the person, and later their token, somewhere they did not type.
    response = await fetch(`${origin}/api/mobile/installation`, { redirect: 'error' });
  } catch {
    throw new ConnectError('unreachable');
  }
  if (response.status === 404) throw new ConnectError('no-phones');
  const parsed = mobileInstallationSchema.safeParse(await response.json().catch(() => null));
  if (!response.ok || !parsed.success) throw new ConnectError('unreachable');
  if (!isSafeUrl(new URL(parsed.data.issuer))) throw new ConnectError('insecure');
  if (versionBelow(appVersion, parsed.data.minimumAppVersion)) throw new ConnectError('outdated');
  return { origin, ...parsed.data };
}
