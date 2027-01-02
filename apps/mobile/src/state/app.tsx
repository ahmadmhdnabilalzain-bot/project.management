import { mobileMeSchema, type MobileMe } from '@pm/contracts';
import * as Crypto from 'expo-crypto';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { type Installation } from '../core/installation';
import { readThrough } from '../core/cache';
import { claim } from '../core/owner';
import { SignedOutError } from '../core/session';
import { secrets } from '../platform/store';
import { askForCode } from '../platform/sign-in';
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
  const { services, me, writer } = useApp();
  return services !== null && me !== null ? { services, me, writer } : null;
}

export function AppProvider({ children }: { readonly children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [services, setServices] = useState<Services | null>(null);
  const [me, setMe] = useState<MobileMe | null>(null);

  const load = useCallback(async (current: Services) => {
    if (!(await current.session.isSignedIn())) {
      setPhase('sign-in');
      return;
    }
    current.api.company = await current.store.read(COMPANY_KEY);
    try {
      const read = await readThrough(
        { store: current.store, now: Date.now },
        'me',
        mobileMeSchema,
        () => current.api.call('/v1/mobile/me', mobileMeSchema),
      );
      const { userId, organisationId } = read.value;
      if (organisationId !== null) await claim(current.store, `${userId}:${organisationId}`);
      setMe(read.value);
      setPhase('ready');
    } catch (error) {
      // No signal and nothing kept, or the sign-in ended: the sign-in screen says which.
      setPhase(error instanceof SignedOutError ? 'sign-in' : 'sign-in');
    }
  }, []);

  const start = useCallback(
    async (installation: Installation) => {
      const created = await createServices(installation);
      setServices(created);
      await load(created);
    },
    [load],
  );

  useEffect(() => {
    void (async () => {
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
        await services.session.redeem(code);
        // Whoever was here before is not shown to whoever is here now, even without a signal.
        await services.store.remove('cache:me');
        await load(services);
        return true;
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
        await services.session.end();
        await services.store.clear();
        await secrets.remove(INSTALLATION_KEY);
        setServices(null);
        setMe(null);
        setPhase('connect');
      },
    }),
    [phase, services, me, start, load],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const newId = (): string => Crypto.randomUUID();
