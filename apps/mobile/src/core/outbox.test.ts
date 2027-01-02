import { randomUUID } from 'node:crypto';
import { ACTING_AS_HEADER, type RaiseBlockerRequest } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { MemoryStore } from './memory-store';
import { LIMITS, PHOTO_REFUSED, Outbox } from './outbox';
import { DAY_MS } from './ports';
import { Session } from './session';
import { accessTokenFor, type Call, fakeFetch, INSTALLATION, json } from './testing';

const PROJECT = randomUUID();
const ME = `${randomUUID()}:${randomUUID()}`;
const OTHER = `${randomUUID()}:${randomUUID()}`;
const PHOTO = Buffer.from('jpeg-bytes').toString('base64');

const request = (): RaiseBlockerRequest => ({
  clientId: randomUUID(),
  blockedOrgId: randomUUID(),
  blockingOrgId: randomUUID(),
  reasonCategory: 'material',
  titleEn: 'Blocks not delivered',
  locationId: randomUUID(),
  neededBy: '2027-01-10',
  impactLevel: 'high',
  source: { kind: 'manual' },
});

const attachment = (id: string) => ({
  id,
  projectId: PROJECT,
  recordType: 'blocker',
  recordId: randomUUID(),
  filename: 'p.jpg',
  contentType: 'image/jpeg',
  sizeBytes: 10,
  status: 'pending_upload',
  refusalReason: null,
  createdAt: '2027-01-02T00:00:00.000Z',
});

/** A server that accepts everything, unless the test says otherwise for one call. */
function server(override: (call: Call) => Response | null | undefined = () => undefined) {
  const blockerId = randomUUID();
  return (call: Call): Response | null => {
    const special = override(call);
    if (special !== undefined) return special;
    if (call.url.includes('/openid-connect/')) {
      return json({ access_token: accessTokenFor('a'), refresh_token: 'r', expires_in: 300 });
    }
    if (call.url.endsWith('/blockers')) {
      return json({ blockerId, ref: 'BLK-1', created: true }, 201);
    }
    if (call.url.endsWith('/attachments')) {
      return json(
        {
          attachment: attachment(randomUUID()),
          upload: {
            url: 'https://files.example.test/put',
            method: 'PUT',
            headers: { 'content-type': 'image/jpeg' },
            expiresAt: '2027-01-02T00:05:00.000Z',
          },
        },
        201,
      );
    }
    if (call.url.endsWith('/complete')) return json(attachment(randomUUID()));
    return json(null);
  };
}

async function setUp(answer = server()) {
  const store = new MemoryStore();
  const secrets = new MemoryStore();
  await secrets.write('refresh-token', 'r0');
  const clock = { now: 100 * DAY_MS };
  const net = { answer };
  const { fetch, calls } = fakeFetch((call) => net.answer(call));
  const session = new Session({ installation: INSTALLATION, secrets, fetch, now: () => clock.now });
  const api = new Api({ installation: INSTALLATION, session, fetch });
  const outbox = new Outbox({
    store,
    now: () => clock.now,
    fetch,
    codec: {
      bytes: (base64) => new Uint8Array(Buffer.from(base64, 'base64')),
      sha256: () => Promise.resolve('0'.repeat(64)),
    },
  });
  const posts = () => calls.filter((call) => call.url.endsWith('/blockers'));
  const add = async (photos = 0, writer = ME) => {
    const body = request();
    await outbox.add(
      writer,
      PROJECT,
      body,
      Array.from({ length: photos }, () => ({ id: randomUUID(), base64: PHOTO })),
    );
    clock.now += 1;
    return body.clientId;
  };
  return { store, outbox, api, clock, net, calls, posts, add };
}

describe('unsent work', () => {
  it('is sent in the order written, with its photos after it, and then removed', async () => {
    const { outbox, api, calls, add, store, posts } = await setUp();
    const first = await add(1);
    const second = await add();

    await outbox.send(api, ME);

    expect(posts().map((call) => (JSON.parse(call.body) as RaiseBlockerRequest).clientId)).toEqual([
      first,
      second,
    ]);
    expect(
      calls.map((call) => call.url.split('/').at(-1)).filter((end) => end !== 'token'),
    ).toEqual(['blockers', 'attachments', 'put', 'complete', 'blockers']);
    expect(posts()[0]?.headers[ACTING_AS_HEADER]).toBe(ME);
    expect(await store.keys('')).toEqual([]);
  });

  it.each([
    ['there is no signal', null],
    ['the server fails', json({}, 503)],
    ['the server asks to slow down', json({}, 429)],
    ['the token is refused', json({}, 401)],
    ['another person is signed in', json({ code: 'ACTING_AS_CHANGED' }, 409)],
  ])('waits, in order, when %s', async (_name, response) => {
    const { outbox, api, add, posts } = await setUp(
      server((call) => (call.url.endsWith('/blockers') ? response : undefined)),
    );
    await add();
    await add();

    await outbox.send(api, ME);

    expect(posts()).toHaveLength(1);
    expect((await outbox.list(ME)).map((entry) => entry.refused)).toEqual([null, null]);
  });

  it('keeps a refused entry with its reason, sends the rest and never retries it', async () => {
    let first = true;
    const { outbox, api, add, posts } = await setUp(
      server((call) => {
        if (!call.url.endsWith('/blockers') || !first) return undefined;
        first = false;
        return json({ code: 'MONEY_IN_TEXT' }, 422);
      }),
    );
    await add();
    await add();

    await outbox.send(api, ME);
    await outbox.send(api, ME);

    expect(posts()).toHaveLength(2);
    expect((await outbox.list(ME)).map((entry) => entry.refused)).toEqual(['MONEY_IN_TEXT']);
  });

  it('does not raise the blocker again when only a photo is left', async () => {
    const { outbox, api, add, posts, net, calls } = await setUp(
      server((call) => (call.url.endsWith('/put') ? null : undefined)),
    );
    await add(2);
    await outbox.send(api, ME);
    net.answer = server();

    await outbox.send(api, ME);

    expect(posts()).toHaveLength(1);
    expect(await outbox.list(ME)).toEqual([]);
    const keys = calls
      .filter((call) => call.url.endsWith('/attachments'))
      .map((call) => call.headers['idempotency-key']);
    // The interrupted photo is asked for again under the same key.
    expect(keys[0]).toBe(keys[1]);
    expect(new Set(keys).size).toBe(2);
    // Quoted, as the server reads it (docs/api/conventions.md 4.1).
    expect(keys[0]).toMatch(/^"[A-Za-z0-9._~-]{8,64}"$/);
  });

  it('runs once when started twice', async () => {
    const { outbox, api, add, posts } = await setUp();
    await add();

    await Promise.all([outbox.send(api, ME), outbox.send(api, ME)]);

    expect(posts()).toHaveLength(1);
  });

  it('shows and sends only the writer’s own, and keeps another’s through their sign-out', async () => {
    const { outbox, api, add, posts } = await setUp();
    const theirs = await add(1, OTHER);
    const mine = await add(1);

    await outbox.discard(OTHER, mine);
    const keep = await outbox.keysToKeep(ME);

    expect(keep).toHaveLength(2);
    expect(keep[0]).toBe(`outbox:${theirs}`);
    expect(keep[1]).toMatch(/^photo:/);
    await outbox.discard(ME, mine);
    await outbox.send(api, ME);
    expect(posts()).toHaveLength(0);
    expect(await outbox.list(OTHER)).toHaveLength(1);
  });

  it('keeps everything unsent when nobody is signed in', async () => {
    const { outbox, add } = await setUp();
    await add();
    await add(0, OTHER);

    expect(await outbox.keysToKeep(null)).toHaveLength(2);
  });

  it('does not let what another person left count against the limits', async () => {
    const { outbox, add } = await setUp();
    for (let count = 0; count < LIMITS.entries; count += 1) await add(0, OTHER);

    await add();

    expect(await outbox.list(ME)).toHaveLength(1);
  });

  it('refuses more than the limits, and writes nothing then', async () => {
    const { outbox, add, store } = await setUp();

    await expect(add(LIMITS.photos + 1)).rejects.toMatchObject({ limit: 'photos' });
    const large = 'A'.repeat(Math.ceil(((LIMITS.photoBytes + 3) * 4) / 3));
    await expect(
      outbox.add(ME, PROJECT, request(), [{ id: randomUUID(), base64: large }]),
    ).rejects.toMatchObject({ limit: 'photoBytes' });
    expect(await store.keys('')).toEqual([]);

    for (let count = 0; count < LIMITS.entries; count += 1) await add();
    await expect(add()).rejects.toMatchObject({ limit: 'entries' });
  });
});

describe('unsent work when something goes wrong half way', () => {
  it('leaves no photo behind when the entry cannot be written', async () => {
    const { add, store } = await setUp();
    const write = store.write.bind(store);
    store.write = (key, value) =>
      key.startsWith('outbox:') ? Promise.reject(new Error('disk full')) : write(key, value);

    await expect(add(2)).rejects.toThrow('disk full');

    expect(await store.keys('')).toEqual([]);
  });

  it('remembers what had arrived when a later photo is refused', async () => {
    let slots = 0;
    const { outbox, api, add } = await setUp(
      server((call) => {
        if (!call.url.endsWith('/attachments')) return undefined;
        slots += 1;
        return slots === 1 ? undefined : json({ code: 'FILE_TOO_LARGE' }, 422);
      }),
    );
    await add(2);

    await outbox.send(api, ME);

    const [entry] = await outbox.list(ME);
    expect(entry?.refused).toBe('FILE_TOO_LARGE');
    expect(entry?.blockerId).not.toBeNull();
    expect(entry?.photos.map((photo) => photo.sent)).toEqual([true, false]);
  });

  const answering = (status: string) =>
    server((call) => {
      if (call.url.endsWith('/put')) return json({}, 403);
      return call.method === 'GET' && /\/attachments\/[^/]+$/.test(call.url)
        ? json({ ...attachment(randomUUID()), status })
        : undefined;
    });

  it('keeps a photo whose place the server has swept, and sends it to a new one', async () => {
    const { outbox, api, add, net, calls, store } = await setUp(answering('deleted'));
    await add(1);

    await outbox.send(api, ME);
    expect(await store.keys('photo:')).toHaveLength(1);
    net.answer = server();
    await outbox.send(api, ME);

    const keys = calls
      .filter((call) => call.url.endsWith('/attachments'))
      .map((call) => call.headers['idempotency-key']);
    expect(new Set(keys).size).toBe(2);
    expect(await outbox.list(ME)).toEqual([]);
  });

  it.each(['infected', 'rejected'])(
    'keeps an entry whose photo is %s, and says so',
    async (status) => {
      const { outbox, api, add, store } = await setUp(answering(status));
      await add(1);

      await outbox.send(api, ME);

      expect(await outbox.list(ME)).toMatchObject([{ refused: PHOTO_REFUSED }]);
      expect(await store.keys('photo:')).toHaveLength(1);
    },
  );

  it('asks for a new address when storage refuses the one it was given', async () => {
    const { outbox, api, add, net, calls } = await setUp(
      server((call) => (call.url.endsWith('/put') ? json({}, 403) : undefined)),
    );
    const waiting = server((call) =>
      call.method === 'GET' && /\/attachments\/[^/]+$/.test(call.url)
        ? json(attachment(randomUUID()))
        : undefined,
    );
    net.answer = (call) => (call.url.endsWith('/put') ? json({}, 403) : waiting(call));
    await add(1);
    await outbox.send(api, ME);
    net.answer = waiting;

    await outbox.send(api, ME);

    const keys = calls
      .filter((call) => call.url.endsWith('/attachments'))
      .map((call) => call.headers['idempotency-key']);
    expect(new Set(keys).size).toBe(2);
    for (const key of keys) expect(key).toMatch(/^"[A-Za-z0-9._~-]{8,64}"$/);
    expect(await outbox.list(ME)).toEqual([]);
  });

  it('does not send a photo twice whose arrival it did not hear of', async () => {
    const { outbox, api, add, calls } = await setUp(
      server((call) => {
        if (call.url.endsWith('/put')) return json({}, 403);
        return call.method === 'GET' && /\/attachments\/[^/]+$/.test(call.url)
          ? json({ ...attachment(randomUUID()), status: 'clean' })
          : undefined;
      }),
    );
    await add(1);

    await outbox.send(api, ME);

    expect(calls.filter((call) => call.url.endsWith('/attachments'))).toHaveLength(1);
    expect(await outbox.list(ME)).toEqual([]);
  });

  it('can be discarded while it waits, and stays discarded while a send is on its way', async () => {
    const { outbox, api, add, store } = await setUp(
      server((call) => (call.url.endsWith('/put') ? null : undefined)),
    );
    const id = await add(1);

    await Promise.all([outbox.send(api, ME), outbox.discard(ME, id)]);

    expect(await store.keys('')).toEqual([]);
  });
});

describe('unsent work that can no longer be read', () => {
  const broken = async () => {
    const world = await setUp();
    const id = await world.add(1);
    const theirs = await world.add(1, OTHER);
    const key = `outbox:${id}`;
    const [photo] = await world.outbox.list(ME).then((own) => own.flatMap((entry) => entry.photos));
    if (photo === undefined) throw new Error('no photo was kept');
    // As after an update that wants another shape.
    await world.store.write(key, JSON.stringify({ id, photos: [{ id: photo.id }] }));
    return { ...world, id, theirs, key, photoKey: `photo:${photo.id}` };
  };

  it.each([
    ['the person who wrote it', ME],
    ['another person', OTHER],
    ['nobody in particular', null],
  ])('stays, with its photo, when %s signs out', async (_name, leaving) => {
    const { outbox, key, photoKey } = await broken();

    const keep = await outbox.keysToKeep(leaving);

    expect(keep).toEqual(expect.arrayContaining([key, photoKey]));
    expect(new Set(keep).size).toBe(keep.length);
  });

  it('does not keep the leaving person’s readable work with it', async () => {
    const { outbox, add, key } = await broken();
    const readable = await add(1);

    const keep = await outbox.keysToKeep(ME);

    expect(keep).toContain(key);
    expect(keep).not.toContain(`outbox:${readable}`);
    // The broken entry's photo and the other person's; not the readable one's.
    expect(keep.filter((one) => one.startsWith('photo:'))).toHaveLength(2);
  });

  it('is listed as unreadable, and is never sent', async () => {
    const { outbox, api, id, posts, store, key } = await broken();

    await outbox.send(api, ME);

    expect(await outbox.unreadable(ME)).toEqual([id]);
    expect(await outbox.list(ME)).toEqual([]);
    expect(posts()).toHaveLength(0);
    expect(await store.read(key)).not.toBeNull();
  });

  it('goes, with the photo it names, only when it is discarded', async () => {
    const { outbox, id, store, theirs } = await broken();

    await outbox.discardUnreadable(ME, id);

    expect(await outbox.unreadable(ME)).toEqual([]);
    expect((await store.keys('outbox:')).sort()).toEqual([`outbox:${theirs}`]);
    expect(await store.keys('photo:')).toHaveLength(1);
  });

  it('is another person’s alone to see and discard when its writer can still be read', async () => {
    const { outbox, id, key, store } = await broken();
    await store.write(key, JSON.stringify({ id, writer: OTHER }));

    await outbox.discardUnreadable(ME, id);

    expect(await outbox.unreadable(ME)).toEqual([]);
    expect(await outbox.unreadable(OTHER)).toEqual([id]);
    expect(await store.read(key)).not.toBeNull();
  });

  it('cannot be used to discard work that can be read', async () => {
    const { outbox, theirs } = await broken();

    await outbox.discardUnreadable(ME, theirs);

    expect(await outbox.list(OTHER)).toHaveLength(1);
  });
});
