import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { Drawings } from './drawings';
import { ConnectError } from './installation';
import { MemoryStore } from './memory-store';
import { OWNER_KEY } from './owner';
import { DAY_MS } from './ports';
import { Session, SignedOutError } from './session';
import { accessTokenFor, type Call, fakeFetch, INSTALLATION, json } from './testing';

const PROJECT = randomUUID();
const DRAWING = randomUUID();
const OLD = randomUUID();
const NEW = randomUUID();

const detail = (revisionId: string, code: string) => ({
  id: DRAWING,
  ref: 'A-101',
  titleEn: 'Ground floor',
  titleAr: null,
  disciplineCode: 'AR',
  drawingType: 'ifc',
  phase: null,
  locationNodeId: null,
  originatorOrgId: randomUUID(),
  originatorName: 'Consultant',
  status: 'published',
  sheetNumber: null,
  currentRevision: { id: revisionId, code, statusCode: null, publishedAt: null },
  rowVersion: 1,
  updatedAt: '2027-01-02T00:00:00.000Z',
  actions: [],
  publishedRevisionWithheld: false,
  revisions: [],
});

interface Server {
  current: [string, string];
  drawing?: Response | null;
  file?: Response | null;
  link?: Response;
  /** A drawing the server no longer shows. */
  withdrawn?: string;
}

async function setUp() {
  const server: Server = { current: [OLD, 'C01'] };
  const answer = (call: Call): Response | null => {
    if (call.url.includes('/openid-connect/')) {
      return json({ access_token: accessTokenFor('a'), refresh_token: 'r', expires_in: 300 });
    }
    if (call.url.includes('/file?')) {
      if (server.link !== undefined) return server.link;
      return json({
        url: `https://files.example.test/${server.current[1]}`,
        expiresAt: '2027-01-02T00:05:00.000Z',
        filename: 'A-101.pdf',
        contentType: 'application/pdf',
      });
    }
    if (call.url.startsWith('https://files.')) {
      return server.file === undefined ? new Response(`sheet ${server.current[1]}`) : server.file;
    }
    if (server.withdrawn !== undefined && call.url.includes(server.withdrawn)) {
      return json({ code: 'NOT_FOUND' }, 404);
    }
    return server.drawing === undefined ? json(detail(...server.current)) : server.drawing;
  };
  const { fetch, calls } = fakeFetch(answer);
  const secrets = new MemoryStore();
  await secrets.write('refresh-token', 'r0');
  const clock = { now: 100 * DAY_MS };
  const session = new Session({ installation: INSTALLATION, secrets, fetch, now: () => clock.now });
  const api = new Api({ installation: INSTALLATION, session, fetch });
  const store = new MemoryStore();
  const drawings = new Drawings({
    store,
    now: () => clock.now,
    fetch,
    base64: (bytes) => Buffer.from(bytes).toString('base64'),
  });
  await drawings.keep(api, PROJECT, DRAWING);
  const sheet = async () =>
    Buffer.from((await drawings.open(DRAWING))?.base64 ?? '', 'base64').toString();
  return { server, drawings, api, clock, calls, store, sheet };
}

describe('a drawing kept on the phone', () => {
  it('is asked for as a copy, so that the server enforces the right to take one', async () => {
    const { calls, sheet } = await setUp();

    expect(calls.some((call) => call.url.endsWith(`${OLD}/file?disposition=attachment`))).toBe(
      true,
    );
    expect(await sheet()).toBe('sheet C01');
  });

  it('is replaced by a newer revision', async () => {
    const { server, drawings, api, sheet } = await setUp();
    server.current = [NEW, 'C02'];

    await drawings.refresh(api);

    expect(await drawings.list()).toMatchObject([{ code: 'C02', superseded: false }]);
    expect(await sheet()).toBe('sheet C02');
  });

  it('stays, marked superseded, until the newer sheet has arrived', async () => {
    const { server, drawings, api, sheet } = await setUp();
    server.current = [NEW, 'C02'];
    server.file = null;

    await drawings.refresh(api);

    expect(await drawings.list()).toMatchObject([{ code: 'C01', superseded: true }]);
    expect(await sheet()).toBe('sheet C01');
  });

  it.each([404, 403])('is removed when the server answers %i', async (status) => {
    const { server, drawings, api, store } = await setUp();
    server.drawing = json({ code: 'X' }, status);

    await drawings.refresh(api);

    expect(await store.keys('')).toEqual([]);
  });

  it('is removed when the right to hold a copy is taken away', async () => {
    const { server, drawings, api, store } = await setUp();
    server.link = json({ code: 'FORBIDDEN' }, 403);

    await drawings.refresh(api);

    expect(await store.keys('')).toEqual([]);
  });

  it('is removed when the sheet is withdrawn', async () => {
    const { server, drawings, api, store } = await setUp();
    server.drawing = json({ ...detail(OLD, 'C01'), currentRevision: null });

    await drawings.refresh(api);

    expect(await store.keys('')).toEqual([]);
  });

  it('keeps its last check time when there is no signal', async () => {
    const { server, drawings, api, clock } = await setUp();
    server.drawing = null;
    const before = clock.now;
    clock.now += DAY_MS;

    await drawings.refresh(api);

    expect(await drawings.list()).toMatchObject([{ checkedAt: before, superseded: false }]);
  });

  it('is removed after thirty days without being opened', async () => {
    const { server, drawings, api, clock, store } = await setUp();
    server.drawing = null;
    clock.now += 30 * DAY_MS + 1;

    await drawings.refresh(api);

    expect(await store.keys('')).toEqual([]);
  });
});

describe('a kept sheet and the phone around it', () => {
  it('is removed when a newer revision is withheld: the right to hold it cannot be asked', async () => {
    const { server, drawings, api, store } = await setUp();
    server.drawing = json({
      ...detail(OLD, 'C01'),
      currentRevision: null,
      publishedRevisionWithheld: true,
    });

    await drawings.refresh(api);

    expect(await store.keys('')).toEqual([]);
  });

  it('expires without a signal even when a sheet before it was opened lately', async () => {
    const { server, drawings, api, clock, store } = await setUp();
    const older = JSON.parse((await store.read(`drawing:${DRAWING}`)) ?? '') as object;
    const stale = randomUUID();
    await store.write(
      `drawing:${stale}`,
      JSON.stringify({ ...older, drawingId: stale, ref: 'Z-999', openedAt: clock.now }),
    );
    await store.write(`drawing:${DRAWING}`, JSON.stringify({ ...older, openedAt: 0 }));
    await store.write(
      `drawing:${stale}`,
      JSON.stringify({ ...older, drawingId: stale, ref: '0-000', openedAt: clock.now }),
    );
    server.drawing = null;

    await drawings.refresh(api);

    expect((await drawings.list()).map((one) => one.drawingId)).toEqual([stale]);
  });

  it('is not unmarked by being opened while a newer revision is found', async () => {
    const { server, drawings, api, sheet } = await setUp();
    server.current = [NEW, 'C02'];
    server.file = null;

    await Promise.all([sheet(), drawings.refresh(api)]);

    expect(await drawings.list()).toMatchObject([{ superseded: true }]);
  });

  it('never carries the label of another revision when the label cannot be written', async () => {
    const { server, drawings, api, store, sheet } = await setUp();
    server.current = [NEW, 'C02'];
    const write = store.write.bind(store);
    store.write = (key, value) =>
      key.startsWith('drawing:') && value.includes('C02')
        ? Promise.reject(new Error('disk full'))
        : write(key, value);

    await expect(drawings.refresh(api)).rejects.toThrow('disk full');

    expect(await drawings.list()).toMatchObject([{ code: 'C01', superseded: true }]);
    expect(await sheet()).toBe('sheet C01');
  });

  it('leaves one sheet behind when replaced', async () => {
    const { server, drawings, api, store } = await setUp();
    server.current = [NEW, 'C02'];

    await drawings.refresh(api);

    expect(await store.keys('sheet:')).toHaveLength(1);
  });

  it('is not brought back by a refresh that was on its way when the person removed it', async () => {
    const { server, drawings, api, store } = await setUp();
    server.current = [NEW, 'C02'];
    const stop = drawings.subscribe(() => {
      stop();
      void drawings.remove(DRAWING);
    });

    await drawings.refresh(api);

    expect(await store.keys('')).toEqual([]);
  });

  it('is not written for the person who follows on the same phone', async () => {
    const { drawings, api, store } = await setUp();
    await store.write('owner', 'first:company');
    await drawings.remove(DRAWING);
    const write = store.write.bind(store);
    store.write = async (key, value) => {
      await write(key, value);
      if (key.startsWith('sheet:')) await write('owner', 'second:company');
    };

    await expect(drawings.keep(api, PROJECT, DRAWING)).rejects.toBeInstanceOf(SignedOutError);

    expect(await store.keys('drawing:')).toEqual([]);
    expect(await store.keys('sheet:')).toEqual([]);
  });

  it('is never fetched over an unencrypted address', async () => {
    const { server, drawings, api, calls } = await setUp();
    server.link = json({
      url: 'http://files.example.test/C01',
      expiresAt: '2027-01-02T00:05:00.000Z',
      filename: 'A-101.pdf',
      contentType: 'application/pdf',
    });

    await expect(drawings.keep(api, PROJECT, DRAWING)).rejects.toBeInstanceOf(ConnectError);

    expect(calls.filter((call) => call.url.startsWith('http://'))).toEqual([]);
  });

  it('can be looked at with a signal without a copy being taken', async () => {
    const { drawings, api, calls, store } = await setUp();
    await drawings.remove(DRAWING);
    calls.length = 0;

    const shown = await drawings.view(api, PROJECT, DRAWING);

    expect(Buffer.from(shown.base64, 'base64').toString()).toBe('sheet C01');
    expect(calls.some((call) => call.url.endsWith('/file?disposition=inline'))).toBe(true);
    expect(calls.some((call) => call.url.includes('attachment'))).toBe(false);
    expect(await store.keys('')).toEqual([]);
  });

  it('tells the screens that show it when a refresh changes it', async () => {
    const { server, drawings, api, sheet } = await setUp();
    let changes = 0;
    const stop = drawings.subscribe(() => {
      changes += 1;
    });
    await sheet();
    expect(changes).toBe(0);
    server.current = [NEW, 'C02'];

    await drawings.refresh(api);
    expect(changes).toBeGreaterThan(0);

    stop();
    const seen = changes;
    await drawings.remove(DRAWING);
    expect(changes).toBe(seen);
  });

  it('goes on to the other sheets when storage refuses one', async () => {
    const { drawings, api, server, store, clock } = await setUp();
    await drawings.keep(api, PROJECT, DRAWING);
    // A second one, later in the list, with a newer revision it cannot fetch either.
    const second = randomUUID();
    const first = JSON.parse((await store.read(`drawing:${DRAWING}`)) ?? '{}') as object;
    await store.write(
      `drawing:${second}`,
      JSON.stringify({ ...first, drawingId: second, ref: 'Z-900', openedAt: clock.now }),
    );
    server.current = [NEW, 'C02'];
    server.file = new Response(null, { status: 404 });

    expect(await drawings.refresh(api)).toBe(false);

    const kept = await drawings.list();
    expect(kept.map((one) => one.superseded)).toEqual([true, true]);
  });

  it('locks a copy that has not been checked for 7 days, until it is checked again', async () => {
    const { drawings, api, clock } = await setUp();

    clock.now += 7 * DAY_MS;
    expect((await drawings.open(DRAWING))?.base64).not.toBeNull();
    clock.now += 1;
    expect(await drawings.open(DRAWING)).toMatchObject({ base64: null, kept: { ref: 'A-101' } });

    await drawings.refresh(api);
    expect((await drawings.open(DRAWING))?.base64).not.toBeNull();
  });

  it('locks a copy when the clock stands before its last check', async () => {
    const { drawings, clock } = await setUp();

    clock.now -= 5 * 60_000;
    expect((await drawings.open(DRAWING))?.base64).not.toBeNull();
    clock.now -= 1;
    expect((await drawings.open(DRAWING))?.base64).toBeNull();
  });

  it('removes a withdrawn drawing although storage refused the one before it', async () => {
    const { drawings, api, server, store, clock } = await setUp();
    const second = randomUUID();
    const first = JSON.parse((await store.read(`drawing:${DRAWING}`)) ?? '{}') as object;
    await store.write(
      `drawing:${second}`,
      JSON.stringify({ ...first, drawingId: second, ref: 'Z-900', openedAt: clock.now }),
    );
    server.current = [NEW, 'C02'];
    server.file = new Response(null, { status: 404 });
    server.withdrawn = second;

    await drawings.refresh(api);

    expect((await drawings.list()).map((one) => one.drawingId)).toEqual([DRAWING]);
  });

  it('does not write a sheet while the phone is being claimed by another', async () => {
    const { drawings, api, store, server } = await setUp();
    // Nothing kept yet, so that any label or sheet afterwards is the late one.
    await drawings.remove(DRAWING);
    server.current = [NEW, 'C02'];
    await store.write(OWNER_KEY, 'first');
    let finish = (): void => undefined;
    const claimed = drawings.hold(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            void store.write(OWNER_KEY, 'second').then(resolve);
          };
        }),
    );

    const keeping = drawings.keep(api, PROJECT, DRAWING);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await store.keys('sheet:')).toEqual([]);
    finish();

    await claimed;
    await expect(keeping).rejects.toBeInstanceOf(SignedOutError);
    expect(await store.keys('sheet:')).toEqual([]);
    expect(await store.keys('drawing:')).toEqual([]);
  });

  it('says whether every sheet could be checked, and checks once when asked twice', async () => {
    const { server, drawings, api, calls } = await setUp();
    calls.length = 0;

    await expect(Promise.all([drawings.refresh(api), drawings.refresh(api)])).resolves.toEqual([
      true,
      true,
    ]);
    expect(calls.filter((call) => call.url.endsWith(DRAWING))).toHaveLength(1);

    server.drawing = null;
    await expect(drawings.refresh(api)).resolves.toBe(false);
    server.drawing = json({ code: 'X' }, 429);
    await expect(drawings.refresh(api)).resolves.toBe(false);
  });
});
