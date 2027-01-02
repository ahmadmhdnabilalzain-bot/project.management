import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { Api } from '../core/api';
import { Drawings } from '../core/drawings';
import type { Installation } from '../core/installation';
import { namespaced } from '../core/namespaced';
import { Outbox } from '../core/outbox';
import { ScreenLock } from '../core/screen-lock';
import { sealable } from '../core/sealable';
import type { Fetch, Store } from '../core/ports';
import { Session } from '../core/session';
import type { SignOuts } from '../core/sign-outs';
import { codec, toBase64 } from '../platform/codec';
import { deviceLock } from '../platform/device-lock';
import { warn } from '../platform/log';
import { openStore, secrets } from '../platform/store';

export const appVersion = (): string => Constants.expoConfig?.version ?? '0.0.0';

export const appFetch: Fetch = (url, init) => fetch(url, init);

export interface Services {
  readonly installation: Installation;
  readonly store: Store;
  readonly session: Session;
  readonly api: Api;
  readonly outbox: Outbox;
  readonly drawings: Drawings;
  readonly lock: ScreenLock;
  /**
   * Empties the store for good, whatever is still on its way (sign-out). Unsent work that the person
   * leaving did not write stays.
   */
  readonly destroy: (writer: string | null) => Promise<void>;
}

export async function createServices(
  installation: Installation,
  ended: () => void,
  signOuts: SignOuts,
): Promise<Services> {
  // One database per installation (L-059).
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    installation.origin,
  );
  const site = `site-${digest.slice(0, 16)}`;
  const { store, destroy } = sealable(await openStore(site));
  const now = Date.now;
  const keystore = namespaced(secrets, site);
  const session = new Session({
    installation,
    secrets: keystore,
    fetch: appFetch,
    now,
    ended,
    leave: (token) =>
      signOuts.add({ issuer: installation.issuer, clientId: installation.clientId, token }),
    report: warn,
  });
  const outbox = new Outbox({ store, now, fetch: appFetch, codec });
  return {
    installation,
    store,
    session,
    api: new Api({ installation, session, fetch: appFetch }),
    outbox,
    drawings: new Drawings({ store, now, fetch: appFetch, base64: toBase64 }),
    lock: new ScreenLock({ store: keystore, device: deviceLock, now, report: warn }),
    destroy: (writer) => destroy(() => outbox.keysToKeep(writer)),
  };
}
