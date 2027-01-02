import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { Drawings } from './drawings';
import { MemoryStore } from './memory-store';
import { DAY_MS } from './ports';
import { Session } from './session';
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

  it('is marked superseded when a newer revision is withheld from the company', async () => {
    const { server, drawings, api } = await setUp();
    server.drawing = json({ ...detail(OLD, 'C01'), publishedRevisionWithheld: true });

    await drawings.refresh(api);

    expect(await drawings.list()).toMatchObject([{ superseded: true }]);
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
