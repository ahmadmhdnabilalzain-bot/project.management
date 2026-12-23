import type { DecisionSignature } from '@pm/contracts';

const INSTALL_KEY = 'pm.installId';
/** The web app carries no version of its own yet. */
const APP_VERSION = '0.0.0';

const BROWSERS = [
  ['Edg/', 'edge'],
  ['Firefox/', 'firefox'],
  ['Chrome/', 'chromium'],
  ['Safari/', 'safari'],
] as const;

const SYSTEMS = [
  ['Android', 'android'],
  ['iPhone', 'ios'],
  ['iPad', 'ios'],
  ['Windows', 'windows'],
  ['Mac OS', 'macos'],
  ['Linux', 'linux'],
] as const;

const familyOf = (userAgent: string, known: readonly (readonly [string, string])[]): string =>
  known.find(([sign]) => userAgent.includes(sign))?.[1] ?? 'other';

/** A random id for this browser, so that two signatures from one device can be told as one. */
function installId(storage: Storage): string {
  try {
    const stored = storage.getItem(INSTALL_KEY);
    if (stored !== null && /^[0-9A-Za-z._-]{1,128}$/.test(stored)) return stored;
    const made = crypto.randomUUID();
    storage.setItem(INSTALL_KEY, made);
    return made;
  } catch {
    return crypto.randomUUID(); // Blocked storage: a new id each time.
  }
}

/** What travels with a signature about the device: families only, never the whole user agent. */
export function clientFacts(isPhone: boolean): DecisionSignature['client'] {
  return {
    appVersion: APP_VERSION,
    platformClass: isPhone ? 'phone' : 'desktop',
    browserFamily: familyOf(navigator.userAgent, BROWSERS),
    osFamily: familyOf(navigator.userAgent, SYSTEMS),
    installId: installId(window.localStorage),
    deviceTime: new Date().toISOString(),
  };
}
