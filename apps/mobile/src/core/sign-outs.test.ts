import { describe, expect, it } from 'vitest';
import { MemoryStore } from './memory-store';
import { DAY_MS } from './ports';
import { SignOuts } from './sign-outs';
import { type Call, fakeFetch, INSTALLATION, json } from './testing';

const target = (token: string) => ({
  issuer: INSTALLATION.issuer,
  clientId: INSTALLATION.clientId,
  token,
});

function phone(answer: (call: Call) => Response | null) {
  const secrets = new MemoryStore();
  const server = fakeFetch(answer);
  let time = 1_000;
  const reports: string[] = [];
  const signOuts = new SignOuts({
    secrets,
    fetch: server.fetch,
    now: () => time,
    report: (message) => reports.push(message),
  });
  return {
    signOuts,
    calls: server.calls,
    reports,
    secrets,
    wait: (ms: number) => {
      time += ms;
    },
  };
}
const ok = () => new Response(null, { status: 204 });

describe('ending a sign-in at the sign-in server', () => {
  it('sends the refresh token to the logout of the issuer that gave it, and forgets it', async () => {
    const { signOuts, calls, secrets } = phone(ok);

    await signOuts.add(target('r1'));

    expect(await signOuts.flush()).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: `${INSTALLATION.issuer}/protocol/openid-connect/logout`,
      redirect: 'error',
    });
    expect(Object.fromEntries(new URLSearchParams(calls[0]?.body))).toEqual({
      client_id: INSTALLATION.clientId,
      refresh_token: 'r1',
    });
    expect(await secrets.read('ending.0')).toBeNull();
  });

  it('keeps it without a signal, and sends it at the next one', async () => {
    let online = false;
    const { signOuts } = phone(() => (online ? ok() : null));
    await signOuts.add(target('r1'));

    expect(await signOuts.flush()).toBe(1);
    online = true;
    expect(await signOuts.flush()).toBe(0);
    expect(await signOuts.waiting()).toBe(0);
  });

  it('keeps it when the server cannot answer, and says so', async () => {
    const { signOuts, reports } = phone(() => json({}, 503));
    await signOuts.add(target('r1'));

    expect(await signOuts.flush()).toBe(1);
    expect(reports).toHaveLength(1);
  });

  it('counts a token the server no longer knows as ended', async () => {
    const { signOuts } = phone(() => json({ error: 'invalid_grant' }, 400));
    await signOuts.add(target('r1'));

    expect(await signOuts.flush()).toBe(0);
  });

  it('gives up once the token can no longer be alive', async () => {
    const { signOuts, wait, calls } = phone(() => null);
    await signOuts.add(target('r1'));
    wait(31 * DAY_MS);

    expect(await signOuts.flush()).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('keeps several, each for its own server', async () => {
    let online = false;
    const { signOuts, calls } = phone(() => (online ? ok() : null));
    await signOuts.add(target('r1'));
    await signOuts.add({ ...target('r2'), issuer: 'https://other.example.test/id/realms/pm' });
    online = true;

    expect(await signOuts.flush()).toBe(0);
    expect(calls.map((call) => new URL(call.url).host)).toEqual([
      'site.example.test',
      'other.example.test',
    ]);
  });

  it('never keeps more than it has room for, and drops the oldest first', async () => {
    const { signOuts, calls, wait } = phone(() => null);
    for (const token of ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']) {
      await signOuts.add(target(token));
      wait(1);
    }

    expect(await signOuts.waiting()).toBe(5);
    await signOuts.flush();
    expect(calls.map((call) => new URLSearchParams(call.body).get('refresh_token'))).not.toContain(
      'r1',
    );
  });

  it('takes a new one while an earlier one still waits for its answer', async () => {
    const secrets = new MemoryStore();
    let answer: (response: Response) => void = () => undefined;
    const signOuts = new SignOuts({
      secrets,
      fetch: () => new Promise<Response>((resolve) => (answer = resolve)),
      now: () => 0,
      report: () => undefined,
    });
    // Five kept, so that the next one takes the slot of the one being sent.
    for (const token of ['r1', 'r2', 'r3', 'r4', 'r5']) await signOuts.add(target(token));
    const sending = signOuts.flush();
    await new Promise((resolve) => setTimeout(resolve, 5));

    await signOuts.add(target('r6'));
    expect(await secrets.read('ending.0')).toContain('r6');
    for (let count = 0; count < 5; count += 1) {
      answer(ok());
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(await sending).toBe(1);
    expect(await secrets.read('ending.0')).toContain('r6');
  });

  it('sends one noted during a pass before answering the call that followed it', async () => {
    let answer: (response: Response) => void = () => undefined;
    const sent: string[] = [];
    const signOuts = new SignOuts({
      secrets: new MemoryStore(),
      fetch: (_url, init) => {
        sent.push(new URLSearchParams(init?.body as string).get('refresh_token') ?? '');
        if (sent.length > 1) return Promise.resolve(ok());
        return new Promise<Response>((resolve) => (answer = resolve));
      },
      now: () => 0,
      report: () => undefined,
    });
    await signOuts.add(target('r1'));
    const first = signOuts.flush();
    await new Promise((resolve) => setTimeout(resolve, 5));

    await signOuts.add(target('r2'));
    const second = signOuts.flush();
    answer(ok());
    await first;

    expect(await second).toBe(0);
    expect(sent).toEqual(['r1', 'r2']);
  });

  it('sends one at a time when asked twice at once', async () => {
    const { signOuts, calls } = phone(ok);
    await signOuts.add(target('r1'));

    await Promise.all([signOuts.flush(), signOuts.flush()]);

    expect(calls).toHaveLength(1);
  });
});

describe('a sign-out the keystore will not write', () => {
  it('is still counted and sent while the app lives', async () => {
    let signal = false;
    const { signOuts, calls, reports, secrets } = phone(() => (signal ? ok() : null));
    secrets.write = () => Promise.reject(new Error('keystore'));

    await signOuts.add(target('r1'));

    expect(reports).toContain('The sign-out could not be stored');
    expect(await signOuts.flush()).toBe(1);

    signal = true;
    expect(await signOuts.flush()).toBe(0);
    expect(new URLSearchParams(calls.at(-1)?.body).get('refresh_token')).toBe('r1');
  });
});

describe('a sign-out noted after the last count', () => {
  it('says so, so that it is tried again', async () => {
    let added = 0;
    const signOuts = new SignOuts({
      secrets: new MemoryStore(),
      fetch: fakeFetch(ok).fetch,
      now: () => 0,
      report: () => undefined,
      added: () => (added += 1),
    });

    await signOuts.add(target('r1'));

    expect(added).toBe(1);
  });
});
