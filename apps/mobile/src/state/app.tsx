import { mobileMeSchema, type MobileMe } from '@pm/contracts';
import * as Crypto from 'expo-crypto';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type Installation } from '../core/installation';
import { readThrough } from '../core/cache';
import { latest } from '../core/latest';
import { ACCOUNT_KEY, claim } from '../core/owner';
import { secrets } from '../platform/store';
import { discardLeftovers } from '../platform/temporary';
import { askForCode } from '../platform/sign-in';
import { warn } from '../platform/log';
import { createServices, type Services } from './services';

const INSTALLATION_KEY = 'installation';
const COMPANY_KEY = 'company';

export type Phase = 'starting' | 'connect' | 'sign-in' | 'ready';

interface AppState {
  readonly phase: Phase;
  readonly services: Services | null;
  readonly me: MobileMe | null;
  /** `userId:organisationId`, the writer of anything made now. */
  readonly writer: string | null;
  readonly confirm: (installation: Installation) => Promise<void>;
  readonly signIn: () => Promise<boolean>;
  readonly chooseCompany: (organisationId: string) => Promise<void>;
  readonly reload: () => Promise<void>;
  /** Removes everything kept for this installation, the sign-in included. */
  readonly signOut: () => Promise<void>;
}

const Context = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(Context);
  if (state === null) throw new Error('useApp outside AppProvider');
  return state;
}

/** The services and the person, for a screen that exists only when signed in. */
export function useSignedIn() {
  const { phase, services, me, writer } = useApp();
  return phase === 'ready' && services !== null && me !== null ? { services, me, writer } : null;
}

export function AppProvider({ children }: { readonly children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [services, setServices] = useState<Services | null>(null);
  const [me, setMe] = useState<MobileMe | null>(null);
  /** An account still being loaded when the person signs out must not bring them back. */
  const loads = useRef(latest()).current;

  // Nobody's name or projects stay on screen once the sign-in has ended.
  const signedOut = useCallback(() => {
    setMe(null);
    setPhase('sign-in');
  }, []);

  /** Whether the person is now shown as signed in. */
  const load = useCallback(
    async (current: Services): Promise<boolean> => {
      const wanted = loads.begin();
      if (!(await current.session.isSignedIn())) {
        signedOut();
        return false;
      }
      current.api.company = await current.store.read(COMPANY_KEY);
      try {
        const read = await readThrough(
          { store: current.store, now: Date.now },
          'me',
          mobileMeSchema,
          () => current.api.call('/v1/mobile/me', mobileMeSchema),
        );
        if (!wanted()) return false;
        const { userId, organisationId } = read.value;
        await claim(current.store, `${userId}:${organisationId ?? 'none'}`);
        if (!wanted()) return false;
        setMe(read.value);
        setPhase('ready');
        return true;
      } catch (error) {
        // No signal and nothing kept, the sign-in ended, or the server refused this person.
        warn('The person could not be loaded', error);
        if (wanted()) signedOut();
        return false;
      }
    },
    [loads, signedOut],
  );

  const start = useCallback(
    async (installation: Installation) => {
      const created = await createServices(installation, signedOut);
      setServices(created);
      await load(created);
    },
    [load, signedOut],
  );

  useEffect(() => {
    void (async () => {
      discardLeftovers();
      const kept = await secrets.read(INSTALLATION_KEY);
      if (kept === null) setPhase('connect');
      else await start(JSON.parse(kept) as Installation);
    })();
  }, [start]);

  const value = useMemo<AppState>(
    () => ({
      phase,
      services,
      me,
      writer: me?.organisationId == null ? null : `${me.userId}:${me.organisationId}`,
      async confirm(installation) {
        await secrets.write(INSTALLATION_KEY, JSON.stringify(installation));
        await start(installation);
      },
      async signIn() {
        if (services === null) return false;
        const code = await askForCode(services.installation);
        if (code === null) return false;
        // Whoever was here before is not shown to whoever comes now, even without a signal.
        await services.store.remove(ACCOUNT_KEY);
        setMe(null);
        await services.session.redeem(code);
        await services.lock.signedIn();
        return load(services);
      },
      async chooseCompany(organisationId) {
        if (services === null) return;
        await services.store.write(COMPANY_KEY, organisationId);
        await load(services);
      },
      async reload() {
        if (services !== null) await load(services);
      },
      async signOut() {
        if (services === null) return;
        loads.cancel();
        await services.session.end();
        await services.destroy();
        discardLeftovers();
        await secrets.remove(INSTALLATION_KEY);
        setServices(null);
        setMe(null);
        setPhase('connect');
      },
    }),
    [phase, services, me, start, load, loads],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const newId = (): string => Crypto.randomUUID();
