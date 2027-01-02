import { expect, test, type APIResponse, type Browser, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';

// Permits to work on the real stack (M08-1a): real sign-ins, the real API, worker, database, file
// store and scanner. Nothing is simulated and no permit is written into the database. There are no
// screens for permits yet, so each party's acts go through its own signed-in browser to the routes.
// The people, the place and the work are those of infra/story/permits-seed.sql.

const ORIGIN = 'https://127.0.0.1:10443';
const PROJECT = '20000000-0000-4000-8000-000000000003';
const API = `/api/v1/projects/${PROJECT}`;
const ACTIVITY = '80000000-0000-4000-8000-000000000001';
const BLOCK = (n: number) => `80000000-0000-4000-8000-00000000001${String(n)}`;
const ISSUER = {
  userId: '70000000-0000-4000-8000-000000000022',
  employerOrgId: '30000000-0000-4000-8000-000000000001',
};
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const HOUR = 3_600_000;

const PARTIES = [
  'holder',
  'issuer',
  'authoriser',
  'adviser',
  'reviewer',
  'client',
  'rival',
] as const;
type Party = (typeof PARTIES)[number];
type Method = 'POST' | 'PATCH' | 'PUT';
interface Permit {
  readonly id: string;
  readonly ref: string;
  readonly status: string;
  readonly rowVersion: number;
  readonly team: unknown;
  readonly limited: boolean;
  readonly description: string | null;
  readonly openStep: { readonly stepId: string; readonly rowVersion: number } | null;
  readonly history: readonly { readonly to: string; readonly cause: string }[];
}

const seats = new Map<Party, Page>();

/** What was done and what was seen, for the pull request. */
const seen = (line: string) => process.stdout.write(`SEEN ${line}\n`);

async function signIn(browser: Browser, party: Party): Promise<Page> {
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${ORIGIN}/my-work`);
  const field = page.locator('#password');
  await expect(field).toBeVisible();
  await page.locator('#username').fill(`permits.${party}`);
  try {
    await field.fill(PASSWORD);
    await page.locator('#kc-login').click();
    await expect(field).toBeHidden();
  } catch {
    await field.fill('').catch(() => undefined);
    throw new Error(`The identity provider did not sign permits.${party} in.`);
  }
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return page;
}

const of = (party: Party): Page => {
  const page = seats.get(party);
  if (page === undefined) throw new Error(`Nobody signed in as ${party}.`);
  return page;
};

const headers = (version?: number) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${randomUUID()}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

const send = (party: Party, method: Method, url: string, data: object, version?: number) =>
  of(party).request.fetch(`${API}${url}`, { method, data, headers: headers(version) });

async function expectStatus(response: APIResponse, status: number, what: string) {
  expect(response.status(), `${what}: ${await response.text()}`).toBe(status);
}

async function read(party: Party, id: string): Promise<Permit> {
  const response = await of(party).request.get(`${API}/permits/${id}`);
  await expectStatus(response, 200, `${party} reads`);
  return (await response.json()) as Permit;
}

/** One command on a permit, at the version the holder's company reads now. */
async function act(party: Party, id: string, path: string, data: object = {}, method?: Method) {
  const { rowVersion } = await read('holder', id);
  return send(party, method ?? 'POST', `/permits/${id}${path}`, data, rowVersion);
}

async function done(party: Party, id: string, path: string, data: object = {}, method?: Method) {
  await expectStatus(await act(party, id, path, data, method), 200, `${party} ${path || 'edit'}`);
}

async function ask(type: string, block: number, endsInMs: number): Promise<Permit> {
  const from = Date.now() + 5_000;
  const response = await send('holder', 'POST', '/permits', {
    type,
    locationNodeId: BLOCK(block),
    wbsNodeId: ACTIVITY,
    description: 'Welding of the stair handrail.',
    lang: 'en',
    validFrom: new Date(from).toISOString(),
    validTo: new Date(from + endsInMs).toISOString(),
  });
  await expectStatus(response, 201, 'holder asks');
  // Confirmations count from the start of the window.
  await of('holder').waitForTimeout(6_000);
  return (await response.json()) as Permit;
}

/** The real upload: a slot, the bytes to the file store, and the scanner's verdict. */
async function upload(id: string, name: string): Promise<string> {
  const bytes = Buffer.from(`%PDF-1.4\n% Synthetic ${name} of permit ${id}\n%%EOF\n`);
  const slot = await send('holder', 'POST', '/attachments', {
    recordType: 'ptw',
    recordId: id,
    filename: `${name}.pdf`,
    contentType: 'application/pdf',
    sizeBytes: bytes.length,
  });
  await expectStatus(slot, 201, 'upload slot');
  const { attachment, upload: put } = (await slot.json()) as {
    attachment: { id: string };
    upload: { url: string; headers: Record<string, string> };
  };
  const stored = await of('holder').request.put(put.url, { headers: put.headers, data: bytes });
  await expectStatus(stored, 200, 'bytes to the file store');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await send('holder', 'POST', `/attachments/${attachment.id}/complete`, { sha256 });
  await expect
    .poll(
      async () => {
        const got = await of('holder').request.get(`${API}/attachments/${attachment.id}`);
        return ((await got.json()) as { status?: string }).status;
      },
      { timeout: 90_000 },
    )
    .toBe('clean');
  return attachment.id;
}

async function prepare(id: string, files: readonly string[], role: string) {
  const map: Record<string, string> = {};
  for (const name of files) map[name] = await upload(id, name);
  await done('holder', id, '', { files: map }, 'PATCH');
  await done('holder', id, '/team', { members: [{ ...ISSUER, role }] }, 'PUT');
}

async function decide(party: Party, id: string) {
  const { openStep } = await read(party, id);
  if (openStep === null) throw new Error(`No open step for ${party}.`);
  const response = await send(
    party,
    'POST',
    `/workflow/steps/${openStep.stepId}/decisions`,
    { outcome: 'approved' },
    openStep.rowVersion,
  );
  await expectStatus(response, 200, `${party} decides`);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  for (const party of PARTIES) {
    seats.set(party, await signIn(browser, party));
    seen(`permits.${party} signed in at the identity provider`);
  }
});

test('a_hot_works_permit_from_request_to_closing', async () => {
  const { id, ref } = await ask('hot_works', 1, 8 * HOUR);
  seen(`${ref} asked for by the holder`);
  await done('holder', id, '/readings', { kind: 'hot_work_area_cleared' });
  await expectStatus(await act('holder', id, '/submit', { teamInducted: true }), 422, 'no file');
  seen('submit without its file and team refused with 422');
  await prepare(id, ['rams'], 'fire_watch');
  seen('method statement uploaded, scanned clean, team listed');

  for (const party of ['adviser', 'client', 'rival'] as const) {
    const got = await of(party).request.get(`${API}/permits/${id}`);
    expect(got.status(), `${party} reads a draft`).toBe(404);
    seen(`draft: ${party} answered 404`);
  }
  await done('holder', id, '/submit', { teamInducted: true });
  expect((await read('holder', id)).openStep).toBeNull();
  seen('sent; the holder has no step to issue its own permit');

  // The worker tells the issuer; the page is the product's own.
  const issuer = of('issuer');
  await expect(async () => {
    await issuer.goto(`${ORIGIN}/my-work`);
    await expect(issuer.getByText(ref).first()).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  seen(`the issuer's My Work page shows ${ref}`);

  await decide('issuer', id);
  await expectStatus(await act('issuer', id, '/accept'), 403, 'issuer takes over');
  await done('holder', id, '/accept');
  seen('issued by the issuer (their own take-over refused 403); taken over by the holder');

  await done('adviser', id, '/suspend', { reason: 'Sparks near stored timber.' });
  await expectStatus(await act('adviser', id, '/lift-suspension'), 403, 'own stop');
  await expectStatus(await act('authoriser', id, '/lift-suspension'), 403, 'contractor lifts');
  await done('holder', id, '/readings', { kind: 'hot_work_area_cleared' });
  await done('reviewer', id, '/lift-suspension');
  seen('stopped by the consultant; own lift and the contractor’s lift refused 403');
  seen('lifted by a second person of the consultant');
  await done('holder', id, '/suspend', { reason: 'Extinguisher missing.' });
  await done('holder', id, '/readings', { kind: 'hot_work_area_cleared' });
  await done('authoriser', id, '/lift-suspension');
  seen('stopped by the holder’s company and lifted by its authoriser');

  // A contractor's stop is closed by nobody, and the consultant can put its own over it.
  const handback = { handbackNote: 'Area cleared.', siteLeftSafe: true };
  await done('holder', id, '/suspend', { reason: 'Wind rising.' });
  await expectStatus(await act('holder', id, '/close', handback), 422, 'close a stopped permit');
  await done('adviser', id, '/suspend', { reason: 'Stop until the wind drops.' });
  await done('holder', id, '/readings', { kind: 'hot_work_area_cleared' });
  await expectStatus(await act('authoriser', id, '/lift-suspension'), 403, 'contractor lifts');
  await expectStatus(await act('holder', id, '/close', handback), 422, 'close past the stop');
  await done('reviewer', id, '/lift-suspension');
  seen('a stopped permit is not closed (422); the consultant’s stop over it is lifted by its side');

  const validTo = new Date(Date.now() + 20 * HOUR).toISOString();
  const renewal = { validTo, conditionsConfirmed: true };
  await expectStatus(await act('issuer', id, '/renew', renewal), 422, 'nobody asked');
  await done('holder', id, '/renewal-request', renewal);
  await expectStatus(await act('holder', id, '/renew', renewal), 403, 'holder renews');
  await done('issuer', id, '/renew', renewal);
  seen('next period asked by the holder and approved by the issuer (the holder refused 403)');

  // A sent permit is a project-wide record (design 04, WSH), so that work beside it can be
  // planned. Named team lists stay with the holder (named-people privacy).
  for (const party of ['adviser', 'client'] as const) {
    const permit = await read(party, id);
    expect(permit, `${party} reads the whole`).toMatchObject({ limited: false, team: null });
    expect(permit.description).not.toBeNull();
    seen(`${party} reads all of ${ref} (${permit.status}) except the named team`);
  }
  const other = await read('rival', id);
  expect(other).toMatchObject({ limited: true, description: null, team: null, history: [] });
  const files = await of('rival').request.get(`${API}/attachments?recordType=ptw&recordId=${id}`);
  expect(files.status(), 'rival lists the documents').toBe(404);
  seen(`the other contractor reads only what safety needs of ${ref}; its documents answer 404`);
  await expectStatus(await act('rival', id, '/accept'), 403, 'rival takes over');
  await expectStatus(
    await act('rival', id, '/close', { handbackNote: 'Done.', siteLeftSafe: true }),
    403,
    'rival closes',
  );
  seen('the other contractor refused 403 when it tries to take over or close');

  await done('holder', id, '/close', { handbackNote: 'Area cleared.', siteLeftSafe: true });
  expect((await read('holder', id)).status).toBe('closed');
  seen('closed by the holder');
});

test('a_two_role_permit_needs_the_projects_limits_and_an_authoriser', async () => {
  const { id, ref } = await ask('confined_space', 2, 20 * HOUR);
  await prepare(id, ['rams', 'rescue_plan'], 'standby');
  const limits = [
    ['gas.oxygen.min', 19.5],
    ['gas.oxygen.max', 23.5],
    ['gas.flammable.max', 10],
    ['gas.hydrogen_sulphide.max', 5],
    ['gas.carbon_monoxide.max', 25],
    ['gas.max_age_minutes', 60],
  ].map(([key, value]) => ({ key, value, sourceNote: 'Project HSE plan, rev 2.' }));
  for (const party of ['holder', 'authoriser', 'client', 'rival'] as const) {
    const got = await send(party, 'PUT', '/hse-limits', { limits });
    expect([403, 404], `${party} sets limits`).toContain(got.status());
    seen(`gas limits: ${party} refused with ${String(got.status())}`);
  }
  await expectStatus(await send('adviser', 'PUT', '/hse-limits', { limits }), 200, 'limits');
  const own = (value: number) => ({
    limits: [{ key: 'gas.flammable.max', value, sourceNote: 'Our method statement.' }],
  });
  await expectStatus(await send('authoriser', 'PUT', '/hse-limits/own', own(20)), 400, 'looser');
  await expectStatus(await send('authoriser', 'PUT', '/hse-limits/own', own(5)), 200, 'stricter');
  seen('the host’s adviser set the limits; the contractor’s looser one refused, stricter taken');
  for (const [kind, value] of [
    ['oxygen', 20.9],
    ['flammable', 0],
    ['hydrogen_sulphide', 0],
    ['carbon_monoxide', 0],
  ] as const) {
    await done('holder', id, '/readings', { kind, value });
  }
  await done('holder', id, '/submit', { teamInducted: true });
  await decide('issuer', id);
  expect((await read('issuer', id)).openStep).toBeNull();
  await expectStatus(await act('holder', id, '/accept'), 422, 'before the authoriser');
  await decide('authoriser', id);
  await done('holder', id, '/accept');
  seen(`${ref}: limits set, issued, not authorised by its issuer, authorised, taken over`);
});

test('the_worker_ends_a_permit_and_nothing_is_done_to_it_after', async () => {
  const { id, ref } = await ask('hot_works', 3, 2 * 60_000);
  await done('holder', id, '/readings', { kind: 'hot_work_area_cleared' });
  await prepare(id, ['rams'], 'fire_watch');
  await done('holder', id, '/submit', { teamInducted: true });
  await decide('issuer', id);
  await done('holder', id, '/accept');
  await expect
    .poll(async () => (await read('holder', id)).history.at(-1), {
      timeout: 5 * 60_000,
      intervals: [10_000],
    })
    .toMatchObject({ to: 'expired', cause: 'expiry' });
  seen(`${ref}: the worker's sweep wrote it down as expired`);
  const late = await act('adviser', id, '/suspend', { reason: 'Too late.' });
  await expectStatus(late, 422, 'stop after the end');
  expect(await late.text()).toContain('PTW_PAST_VALIDITY');
  seen('a stop after its end refused with PTW_PAST_VALIDITY');
});
