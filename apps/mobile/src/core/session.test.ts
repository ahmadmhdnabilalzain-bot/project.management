import { describe, expect, it, vi } from 'vitest';
import { MemoryStore } from './memory-store';
import { namespaced } from './namespaced';
import { OfflineError, Session, SignedOutError, WrongAddressError } from './session';
import { accessTokenFor, fakeFetch, INSTALLATION, json } from './testing';

function setUp(answer: () => Response | null) {
  const secrets = new MemoryStore();
  const clock = { now: 1_000_000 };
  const { fetch, calls } = fakeFetch(answer);
  const session = new Session({
    installation: INSTALLATION,
    secrets,
    fetch,
    now: () => clock.now,
  });
  return { session, secrets, calls, clock };
}

let issued = 0;
const tokens = () => {
  issued += 1;
  return json({
    access_token: accessTokenFor(`a${String(issued)}`),
    refresh_token: `r${String(issued)}`,
    expires_in: 300,
  });
};

describe('the sign-in of an installation', () => {
  it('is never read for another installation that shares the keystore', async () => {
    const keystore = new MemoryStore();
    const { fetch, calls } = fakeFetch(tokens);
    const of = (site: string) =>
      new Session({
        installation: INSTALLATION,
        secrets: namespaced(keystore, site),
        fetch,
        now: () => 0,
      });
    await of('site-a').redeem({ code: 'c', codeVerifier: 'v', redirectUri: 'app:/callback' });

    await expect(of('site-b').accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect(calls).toHaveLength(1);
  });

  it('asks only its issuer, as the phone client, and keeps the refresh token', async () => {
    const { session, secrets, calls } = setUp(tokens);

    await session.redeem({ code: 'c', codeVerifier: 'v', redirectUri: 'app:/callback' });

    expect(calls[0]?.url).toBe(`${INSTALLATION.issuer}/protocol/openid-connect/token`);
    expect(new URLSearchParams(calls[0]?.body).get('client_id')).toBe('pm-mobile');
    expect(await secrets.keys('')).toEqual(['refresh-token']);
    expect(await session.isSignedIn()).toBe(true);
  });

  it('keeps nothing of a token that does not name the address it connected to', async () => {
    const ended = vi.fn();
    const secrets = new MemoryStore();
    const session = new Session({
      installation: { ...INSTALLATION, origin: 'https://false.example.test' },
      secrets,
      fetch: fakeFetch(tokens).fetch,
      now: () => 0,
      ended,
    });

    await expect(
      session.redeem({ code: 'c', codeVerifier: 'v', redirectUri: 'app:/callback' }),
    ).rejects.toBeInstanceOf(WrongAddressError);
    expect(await secrets.keys('')).toEqual([]);
    expect(ended).toHaveBeenCalled();
  });

  it('says when a sign-in ends, whoever ends it', async () => {
    const ended = vi.fn();
    const secrets = new MemoryStore();
    await secrets.write('refresh-token', 'r0');
    const session = new Session({
      installation: INSTALLATION,
      secrets,
      fetch: fakeFetch(() => json({ error: 'invalid_grant' }, 400)).fetch,
      now: () => 0,
      ended,
    });

    await expect(session.accessToken()).rejects.toBeInstanceOf(SignedOutError);

    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('refreshes once for calls made together, and only near the end of a token', async () => {
    const { session, secrets, calls, clock } = setUp(tokens);
    await secrets.write('refresh-token', 'r0');

    const [first, second] = await Promise.all([session.accessToken(), session.accessToken()]);
    expect(first).toBe(second);
    await session.accessToken();
    expect(calls).toHaveLength(1);

    clock.now += 271_000;
    expect(await session.accessToken()).not.toBe(first);
    expect(calls).toHaveLength(2);
  });

  it('ends when the provider refuses the refresh token', async () => {
    const { session, secrets } = setUp(() => json({ error: 'invalid_grant' }, 400));
    await secrets.write('refresh-token', 'r0');

    await expect(session.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect(await session.isSignedIn()).toBe(false);
  });

  it('stays signed out when a refresh answers after the sign-out', async () => {
    const secrets = new MemoryStore();
    await secrets.write('refresh-token', 'r0');
    let answer: (response: Response) => void = () => undefined;
    const session = new Session({
      installation: INSTALLATION,
      secrets,
      fetch: () => new Promise((resolve) => (answer = resolve)),
      now: () => 0,
    });
    const pending = session.accessToken();
    await new Promise((resolve) => setTimeout(resolve));

    await session.end();
    answer(tokens());

    await expect(pending).rejects.toBeInstanceOf(SignedOutError);
    expect(await secrets.keys('')).toEqual([]);
  });

  it.each([
    ['there is no signal', null],
    ['the provider fails', json({}, 503)],
    ['the answer is not tokens', json({ hello: 1 })],
  ])('stays signed in when %s', async (_name, response) => {
    const { session, secrets } = setUp(() => response);
    await secrets.write('refresh-token', 'r0');

    await expect(session.accessToken()).rejects.toBeInstanceOf(OfflineError);
    expect(await secrets.read('refresh-token')).toBe('r0');
  });
});

describe('a sign-in that changes while the phone is busy', () => {
  it('is not restored by a refresh that had started before the person signed out', async () => {
    const { session, secrets } = setUp(tokens);
    await secrets.write('refresh-token', 'r0');

    const pending = session.accessToken().catch((error: unknown) => error);
    await session.end();

    await expect(pending).resolves.toBeInstanceOf(SignedOutError);
    expect(await secrets.keys('')).toEqual([]);
  });

  it('holds a new refresh token the keystore refused, and writes it next time', async () => {
    const { session, secrets, calls, clock } = setUp(tokens);
    await secrets.write('refresh-token', 'spent');
    const write = secrets.write.bind(secrets);
    secrets.write = () => Promise.reject(new Error('keystore locked'));
    await session.accessToken();
    const held = `r${String(issued)}`;
    secrets.write = write;
    clock.now += 3_600_000;

    await session.accessToken();

    expect(new URLSearchParams(calls.at(-1)?.body).get('refresh_token')).toBe(held);
    expect(await secrets.read('refresh-token')).toBe(`r${String(issued)}`);
  });
});

describe('a refresh token the app drops', () => {
  const CODE = { code: 'c', codeVerifier: 'v', redirectUri: 'app:/callback' };

  function leaving(answer: () => Response | null = tokens) {
    const secrets = new MemoryStore();
    const left: string[] = [];
    const { fetch } = fakeFetch(answer);
    const session = new Session({
      installation: INSTALLATION,
      secrets,
      fetch,
      now: () => 0,
      leave: (token) => {
        left.push(token);
        return Promise.resolve();
      },
    });
    return { session, secrets, left };
  }

  it('is noted to be ended when the person signs out', async () => {
    const { session, left } = leaving();
    await session.redeem(CODE);

    await session.signOut();

    expect(left).toEqual([`r${String(issued)}`]);
    expect(await session.isSignedIn()).toBe(false);
  });

  it('includes the one that arrives after the sign-out', async () => {
    const secrets = new MemoryStore();
    await secrets.write('refresh-token', 'old');
    const left: string[] = [];
    let answer: (response: Response) => void = () => undefined;
    const session = new Session({
      installation: INSTALLATION,
      secrets,
      fetch: () => new Promise<Response>((resolve) => (answer = resolve)),
      now: () => 0,
      leave: (token) => {
        left.push(token);
        return Promise.resolve();
      },
    });
    const late = session.accessToken();
    await new Promise((resolve) => setTimeout(resolve, 5));

    await session.signOut();
    answer(tokens());

    await expect(late).rejects.toBeInstanceOf(SignedOutError);
    expect(left).toEqual(['old', `r${String(issued)}`]);
  });

  it('notes and overwrites a token that arrived while signing out, if it cannot delete', async () => {
    const secrets = new MemoryStore();
    const left: string[] = [];
    const { fetch } = fakeFetch(tokens);
    const session = new Session({
      installation: INSTALLATION,
      secrets,
      fetch,
      now: () => 0,
      leave: (token) => Promise.resolve(void left.push(token)),
    });
    const write = secrets.write.bind(secrets);
    secrets.remove = () => Promise.reject(new Error('keystore'));
    let arrived = '';
    secrets.write = async (key, value) => {
      if (value !== '' && arrived === '') {
        arrived = value;
        // The person leaves while the keystore is still writing what arrived.
        await session.end();
      }
      await write(key, value);
    };

    await expect(session.redeem(CODE)).rejects.toBeInstanceOf(SignedOutError);

    expect(left).toContain(arrived);
    expect(await session.isSignedIn()).toBe(false);
  });

  async function withBroken(operation: 'read' | 'remove') {
    const secrets = new MemoryStore();
    const ended = vi.fn();
    const { fetch, calls } = fakeFetch(tokens);
    const session = new Session({
      installation: INSTALLATION,
      secrets,
      fetch,
      now: () => 0,
      ended,
    });
    await session.redeem(CODE);
    const broken = () => Promise.reject(new Error('keystore'));
    if (operation === 'read') secrets.read = broken;
    else secrets.remove = broken;
    await session.signOut().catch(() => undefined);
    return { session, ended, calls, secrets };
  }

  it('finds no sign-in at a later start when the keystore would not delete it', async () => {
    const { secrets } = await withBroken('remove');
    const { fetch, calls } = fakeFetch(tokens);
    const later = new Session({ installation: INSTALLATION, secrets, fetch, now: () => 0 });

    expect(await later.isSignedIn()).toBe(false);
    await expect(later.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect(calls).toHaveLength(0);
  });

  it('leaves nobody signed in when the keystore cannot be read', async () => {
    const { session, ended, calls } = await withBroken('read');

    expect(ended).toHaveBeenCalledOnce();
    await expect(session.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect(calls).toHaveLength(1);
  });

  it('says the sign-in ended when the keystore cannot remove it, and uses it no more', async () => {
    const { session, ended, calls } = await withBroken('remove');

    expect(ended).toHaveBeenCalledOnce();
    await expect(session.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect(calls).toHaveLength(1);
  });

  it('sends nothing as this person while the sign-out is still being noted', async () => {
    let noted: () => void = () => undefined;
    const { fetch, calls } = fakeFetch(tokens);
    const session = new Session({
      installation: INSTALLATION,
      secrets: new MemoryStore(),
      fetch,
      now: () => 0,
      leave: () => new Promise<void>((resolve) => (noted = resolve)),
    });
    await session.redeem(CODE);

    const gone = session.signOut();
    await new Promise((resolve) => setTimeout(resolve, 5));

    await expect(session.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    noted();
    await gone;
    expect(calls).toHaveLength(1);
  });

  it('does not keep the person signed in when the note cannot be written', async () => {
    const secrets = new MemoryStore();
    const reports: string[] = [];
    const session = new Session({
      installation: INSTALLATION,
      secrets,
      fetch: fakeFetch(tokens).fetch,
      now: () => 0,
      leave: () => Promise.reject(new Error('keystore')),
      report: (message) => reports.push(message),
    });
    await session.redeem(CODE);

    await session.signOut();

    expect(await session.isSignedIn()).toBe(false);
    expect(reports).toHaveLength(1);
  });
});
