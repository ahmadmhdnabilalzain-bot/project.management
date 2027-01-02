import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { walkDevices, walkQueue, walkScreens } from './attendance-screens';
import { pickParty, type Party } from './acts';

// Who is on site, against the real product (M10-3a, and the screens of M10-6b). Each party signs
// in; a gate is enrolled and approved; it sends signed swipes; the lists and the counts
// are read as every party. The set-up data is that of infra/story/attendance-seed.sql.

const PROJECT = '20000000-0000-4000-8000-000000000001';
const GATE_LOCATION = '50000000-0000-4000-8000-0000000000a1';
const BASE = `/api/v1/projects/${PROJECT}`;
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
/** The numbers of other companies move on the quarter hour; waiting for it takes up to 15 minutes. */
const WAIT_FOR_QUARTER = process.env['ATTENDANCE_WAIT_FOR_QUARTER'] === '1';
const QUARTER_HOUR_MS = 15 * 60_000;
const NAMES = ['Adel Omar', 'Bilal Nasr', 'Chadi Fares', 'Dani Haddad', 'Emad Salem'];

interface Answer<Body = unknown> {
  readonly status: number;
  readonly body: Body;
}

async function signIn(
  browser: Browser,
  user: string,
  party: Party = 'Main contractor',
): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await pickParty(page, party);
  await page.locator('#username').fill(`story.${user}`);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await page.waitForURL((url) => url.port === '10443');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  return page;
}

interface Request {
  readonly url: string;
  readonly payload: string | null;
  readonly version: number | null;
  readonly key: string;
}

/** As the web client asks: the session cookie, the CSRF header and an idempotency key. */
async function call<Body>(
  page: Page,
  path: string,
  body?: unknown,
  ifMatch?: number,
): Promise<Answer<Body>> {
  const request: Request = {
    url: `${BASE}${path}`,
    payload: body === undefined ? null : JSON.stringify(body),
    version: ifMatch ?? null,
    key: randomUUID(),
  };
  const answer = await page.evaluate(async ({ url, payload, version, key }: Request) => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (payload !== null) {
      headers['X-PM-CSRF'] = '1';
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = `"${key}"`;
    }
    if (version !== null) headers['If-Match'] = `"${String(version)}"`;
    const response = await fetch(url, {
      method: payload === null ? 'GET' : 'POST',
      headers,
      ...(payload === null ? {} : { body: payload }),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  }, request);
  return answer as Answer<Body>;
}

/** JSON with sorted keys and no spaces: what the signature covers, for these flat values. */
const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(',')}]`
    : value !== null && typeof value === 'object'
      ? `{${Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, each]) => `${JSON.stringify(key)}:${canonical(each)}`)
          .join(',')}}`
      : JSON.stringify(value);

interface Credential {
  readonly keyId: string;
  readonly secret: string;
}

/** What a turnstile does: no session, only its signature. */
async function gateSends(page: Page, credential: Credential, events: readonly unknown[]) {
  const body = canonical({
    batchId: randomUUID(),
    sentAtDeviceTime: new Date().toISOString(),
    events,
  });
  const timestamp = Math.floor(Date.now() / 1_000);
  const nonce = randomBytes(18).toString('base64url');
  const signed = [
    'pm-attendance-ingest-v1',
    credential.keyId,
    String(timestamp),
    nonce,
    createHash('sha256').update(body).digest('hex'),
  ].join('\n');
  const signature = createHmac('sha256', Buffer.from(credential.secret, 'base64url'))
    .update(signed)
    .digest('base64url');
  const response = await page.request.post('/api/v1/attendance-ingest', {
    headers: {
      'content-type': 'application/json',
      'x-device-key-id': credential.keyId,
      'x-device-timestamp': String(timestamp),
      'x-device-nonce': nonce,
      'x-device-signature': signature,
    },
    data: Buffer.from(body),
  });
  expect(response.status(), await response.text()).toBe(200);
}

interface Entry {
  readonly workerReference: string;
  readonly person: { readonly fullName: string } | null;
}
interface Muster {
  readonly accountedFor: Entry[];
  readonly lowAssurance: Entry[];
  readonly unconfirmed: Entry[];
  readonly gates: { readonly name: string; readonly silent: boolean }[];
  readonly otherSilentGates: number;
  readonly complete: boolean;
}
interface Headcount {
  readonly companies: {
    deployed: number;
    onSiteNow: number | null;
    presentToday: number | null;
  }[];
  readonly own: { onSiteNow: number; presentToday: number };
}

const names = (entries: readonly Entry[]) => entries.map((each) => each.person?.fullName).sort();
const LISTS = ['presence', 'muster', 'late', 'absent', 'manpower'] as const;

test('who is on site, for each party', async ({ browser }) => {
  test.setTimeout(WAIT_FOR_QUARTER ? 35 * 60_000 : 14 * 60_000);
  const security = await signIn(browser, 'security');
  const manager = await signIn(browser, 'manager');
  const timekeeper = await signIn(browser, 'timekeeper');
  const engineer = await signIn(browser, 'engineer', 'Consultant');
  const client = await signIn(browser, 'client', 'Client');
  const earlyWorks = await signIn(browser, 'earlyworks');

  const today = new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10);
  const workerIds: string[] = [];
  for (const fullName of NAMES) {
    const added = await call<{ workerId: string }>(timekeeper, '/people', {
      fullName,
      tradeCode: 'mason',
      fromDate: today,
      status: 'active',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    workerIds.push(added.body.workerId);
  }

  const enrolled = await call<{
    device: { id: string; rowVersion: number };
    credential: Credential;
  }>(security, '/attendance-devices', {
    clientId: randomUUID(),
    name: 'Main gate',
    kind: 'turnstile',
    locationId: GATE_LOCATION,
  });
  expect(enrolled.status, JSON.stringify(enrolled.body)).toBe(201);
  const { device, credential } = enrolled.body;
  const approved = await call(
    manager,
    `/attendance-devices/${device.id}/approve`,
    {},
    device.rowVersion,
  );
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);

  // A second gate that never sends: the emergency list must say that it may miss people.
  const quiet = await call<{ device: { id: string; rowVersion: number } }>(
    security,
    '/attendance-devices',
    { clientId: randomUUID(), name: 'East gate', kind: 'turnstile', locationId: GATE_LOCATION },
  );
  expect(quiet.status, JSON.stringify(quiet.body)).toBe(201);
  const quietApproved = await call(
    manager,
    `/attendance-devices/${quiet.body.device.id}/approve`,
    {},
    quiet.body.device.rowVersion,
  );
  expect(quietApproved.status, JSON.stringify(quietApproved.body)).toBe(200);

  const arrived = new Date().toISOString();
  await gateSends(
    security,
    credential,
    workerIds.map((workerRef, index) => ({
      deviceSeq: index + 1,
      deviceTime: arrived,
      direction: 'in',
      verificationMethod: 'device_verified',
      workerRef,
    })),
  );

  for (const holder of [timekeeper, manager]) {
    const muster = await call<Muster>(holder, '/attendance/muster');
    expect(muster.status).toBe(200);
    expect(names(muster.body.accountedFor)).toEqual(NAMES);
    expect(muster.body.complete).toBe(false);
    expect(muster.body.otherSilentGates).toBe(0);
    expect(muster.body.gates.map(({ name, silent }) => ({ name, silent }))).toEqual([
      { name: 'East gate', silent: true },
      { name: 'Main gate', silent: false },
    ]);
  }
  // Another contractor is told that a gate is silent, and not which one.
  const counted = await call<Muster>(earlyWorks, '/attendance/muster');
  expect(counted.body).toMatchObject({ gates: [], otherSilentGates: 1, complete: false });
  const live = await call<{ data: Entry[] }>(manager, '/attendance/presence');
  expect(live.body.data).toHaveLength(NAMES.length);
  const manpower = await call<{ total: number }>(timekeeper, '/attendance/manpower');
  expect(manpower.body.total).toBe(NAMES.length);

  // Another contractor is granted nothing; the consultant and the client have no named lists.
  for (const list of LISTS) {
    const other = await call(earlyWorks, `/attendance/${list}`);
    expect(other.status, list).toBe(200);
    for (const name of NAMES) expect(JSON.stringify(other.body)).not.toContain(name);
    for (const refused of [engineer, client]) {
      expect((await call(refused, `/attendance/${list}`)).status, list).toBe(404);
    }
  }

  // A person left without swiping: typed by the timekeeper, confirmed by the project manager.
  const typed = await call<{ id: string }>(timekeeper, '/attendance/events', {
    workerId: workerIds[0],
    occurredAt: new Date().toISOString(),
    direction: 'out',
    reason: 'FORGOT_TO_SWIPE',
  });
  expect(typed.status, JSON.stringify(typed.body)).toBe(201);
  for (const refused of [engineer, client]) {
    expect((await call(refused, '/attendance/review-queue')).status).toBe(404);
  }
  await walkQueue(timekeeper, manager, NAMES[0] ?? '');
  const after = await call<Muster>(manager, '/attendance/muster');
  expect(names(after.body.accountedFor)).toEqual(NAMES.slice(1));

  const own = await call<Headcount>(manager, '/attendance/headcount');
  expect(own.body.own).toEqual({ onSiteNow: 4, presentToday: 5 });

  // The first of the five has left: the emergency list of the screens holds the other four.
  const onSite = NAMES.slice(1);
  await walkScreens(manager, 'manager', 'holder', onSite);
  await walkScreens(earlyWorks, 'earlyworks', 'other', onSite);
  await walkScreens(engineer, 'consultant', 'counts', onSite);
  await walkScreens(client, 'client', 'counts', onSite);
  await walkDevices(security, manager, client);

  if (WAIT_FOR_QUARTER) {
    await manager.waitForTimeout(QUARTER_HOUR_MS - (Date.now() % QUARTER_HOUR_MS) + 5_000);
  }
  for (const who of [engineer, client, earlyWorks]) {
    const counts = await call<Headcount>(who, '/attendance/headcount');
    expect(counts.status).toBe(200);
    expect(counts.body.own).toEqual({ onSiteNow: 0, presentToday: 0 });
    for (const name of NAMES) expect(JSON.stringify(counts.body)).not.toContain(name);
    expect(counts.body.companies).toMatchObject([{ deployed: 5 }]);
    // Four are inside: under five, so hidden. Five were present today: shown, a quarter on.
    if (WAIT_FOR_QUARTER) {
      expect(counts.body.companies).toMatchObject([{ onSiteNow: null, presentToday: 5 }]);
    }
  }
});
