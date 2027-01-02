/**
 * The template routes the form builder uses (M18-6b), with real sessions: a company administrator
 * writes, checks, publishes and retires its own templates; another company's administrator and a
 * person with no company role reach none of them.
 */
import {
  definitionListSchema,
  formDefinitionSchema,
  formDraftSchema,
  formVersionSchema,
  lintReportSchema,
} from '@pm/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const DEFINITIONS = '/api/v1/form-definitions';

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let host: Browser;
let guest: Browser;
let projectManager: Browser;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function signedIn(companyRole: string | null, isHost: boolean): Promise<Browser> {
  const made = await seatsOn(run, TENANT).seat(PROJECT);
  if (isHost) {
    await run(`update organisations set tenant_owned = true where id = $1`, [made.organisationId]);
  }
  if (companyRole !== null) {
    await run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, $2 from memberships where user_id = $1`,
      [made.userId, companyRole],
    );
  }
  const browser = new Browser(app);
  await browser.signIn(made.subject);
  return browser;
}

const get = (browser: Browser, url: string) => browser.request('GET', url);

const write = (
  browser: Browser,
  method: 'POST' | 'PUT',
  url: string,
  body: object,
  version?: number,
) =>
  browser.request(
    method,
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
    },
    undefined,
    body,
  );

const both = (en: string) => ({ en, ar: 'نص' });

const document = (title: string, fields: object[] = [{ key: 'clean', type: 'check' }]) => ({
  schema: 1,
  key: `form.f${randomBytes(8).toString('hex')}`,
  title: both(title),
  kind: 'safety',
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'checks',
      title: both('Checks'),
      fields: fields.map((field) => ({ label: both('Line'), ...field })),
    },
  ],
});

async function created(browser: Browser, title: string, fields?: object[]) {
  const response = await write(browser, 'POST', DEFINITIONS, {
    document: document(title, fields),
  });
  expect(response.statusCode, response.body).toBe(201);
  return formDefinitionSchema.parse(response.json());
}

const listed = async (browser: Browser) => {
  const response = await get(browser, `${DEFINITIONS}?limit=100`);
  expect(response.statusCode, response.body).toBe(200);
  return definitionListSchema.parse(response.json()).data;
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
    },
    undefined,
    fixture.createAppDatabase(4),
  );
  host = await signedIn('organisation_admin', true);
  guest = await signedIn('organisation_admin', false);
  projectManager = await signedIn(null, false);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the library of a company', () => {
  it('names_each_template_and_says_where_its_newest_version_stands', async () => {
    const made = await created(host, 'Scaffold check');
    const row = async () => (await listed(host)).find((item) => item.id === made.id);
    expect(await row()).toMatchObject({
      title: both('Scaffold check'),
      latestVersion: null,
    });

    const published = await write(host, 'POST', `${DEFINITIONS}/${made.id}/versions`, {}, 1);
    expect(published.statusCode, published.body).toBe(201);
    const version = formVersionSchema.parse(published.json());
    expect((await row())?.latestVersion).toEqual({ number: 1, status: 'published' });

    const retired = await write(host, 'POST', `/api/v1/form-versions/${version.id}/retire`, {
      reason: 'Replaced.',
    });
    expect(retired.statusCode, retired.body).toBe(200);
    expect((await row())?.latestVersion).toEqual({ number: 1, status: 'retired' });
  });

  it('moves_the_draft_on_by_one_when_it_is_published', async () => {
    const made = await created(host, 'Twice');
    const url = `${DEFINITIONS}/${made.id}`;
    const version = async () =>
      formDraftSchema.parse((await get(host, `${url}/draft`)).json()).rowVersion;
    const before = await version();
    const published = await write(host, 'POST', `${url}/versions`, {}, before);
    expect(published.statusCode, published.body).toBe(201);
    // The editor on screen relies on this to save and publish again without reading the draft anew.
    expect(await version()).toBe(before + 1);
  });

  it('takes_the_title_of_the_draft_once_it_differs_from_the_published_one', async () => {
    const made = await created(host, 'First title');
    await write(host, 'POST', `${DEFINITIONS}/${made.id}/versions`, {}, 1);
    const draft = formDraftSchema.parse(
      (await get(host, `${DEFINITIONS}/${made.id}/draft`)).json(),
    );
    const saved = await write(
      host,
      'PUT',
      `${DEFINITIONS}/${made.id}/draft`,
      { document: { ...draft.document, title: both('Second title') } },
      draft.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    const row = (await listed(host)).find((item) => item.id === made.id);
    expect(row?.title.en).toBe('Second title');
  });

  it('answers_a_draft_without_a_title_with_an_empty_one', async () => {
    const response = await write(host, 'POST', DEFINITIONS, {
      document: { key: 'form.untitled', kind: 'safety' },
    });
    expect(response.statusCode, response.body).toBe(201);
    const row = (await listed(host)).find((item) => item.key === 'form.untitled');
    expect(row?.title).toEqual({ en: '', ar: '' });
  });

  it('tells_the_author_in_both_languages_why_a_draft_cannot_be_published', async () => {
    const made = await created(host, 'Empty part', []);
    const report = lintReportSchema.parse(
      (await write(host, 'POST', `${DEFINITIONS}/${made.id}/lint`, {})).json(),
    );
    expect(report.ok).toBe(false);
    expect(report.issues[0]?.message.en).not.toBe('');
    expect(report.issues[0]?.message.ar).not.toBe('');
  });
});

describe('another company, and a person with no company role', () => {
  it('reach_nothing_of_a_draft', async () => {
    const made = await created(host, 'Ours');
    const url = `${DEFINITIONS}/${made.id}`;
    expect((await listed(guest)).map((item) => item.id)).not.toContain(made.id);
    const tries = (browser: Browser) =>
      Promise.all([
        get(browser, url),
        get(browser, `${url}/draft`),
        write(browser, 'PUT', `${url}/draft`, { document: document('Theirs') }, 1),
        write(browser, 'POST', `${url}/lint`, {}),
        write(browser, 'POST', `${url}/versions`, {}, 1),
      ]);
    expect((await tries(guest)).map((response) => response.statusCode)).toEqual([
      404, 404, 404, 404, 404,
    ]);
    for (const response of await tries(projectManager)) {
      expect([403, 404], response.body).toContain(response.statusCode);
    }
    const refused = await write(projectManager, 'POST', DEFINITIONS, {
      document: document('No role'),
    });
    expect([403, 404], refused.body).toContain(refused.statusCode);
    const list = await get(projectManager, DEFINITIONS);
    expect([403, 404], list.body).toContain(list.statusCode);
  });

  it('neither_read_nor_retire_a_published_version', async () => {
    const made = await created(host, 'Published');
    const version = formVersionSchema.parse(
      (await write(host, 'POST', `${DEFINITIONS}/${made.id}/versions`, {}, 1)).json(),
    );
    const url = `/api/v1/form-versions/${version.id}`;
    for (const browser of [guest, projectManager]) {
      for (const response of [
        await get(browser, url),
        await write(browser, 'POST', `${url}/retire`, { reason: 'Not ours.' }),
      ]) {
        expect([403, 404], response.body).toContain(response.statusCode);
      }
    }
    expect((await get(host, url)).statusCode).toBe(200);
  });

  it('a_guest_company_keeps_its_own_library_under_a_key_the_server_chooses', async () => {
    const made = await created(guest, 'Their own');
    expect(made.key).toMatch(/^org\./);
    expect((await listed(host)).map((item) => item.id)).not.toContain(made.id);
  });
});
