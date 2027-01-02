/**
 * The switches of the AI hints, with real sessions: the host's tenant administrator and nobody
 * else; off and without a budget until set; a project only with its guest terms confirmed.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MODULE_SWITCHES } from '../../../src/platform/modules/module-switches.token.js';
import { startAuthApp } from '../../support/auth-session-harness.js';
import { switchesWithOff } from '../../support/module-switches.js';
import {
  PROJECT,
  FOREIGN_PROJECT,
  TENANT_URL,
  projectUrl,
  run,
  OUTSIDERS,
  who,
  get,
  put,
  ENABLE,
  BUDGET,
  government,
  startSettingsWorld,
  stopSettingsWorld,
  database,
} from './hint-settings.fixture.js';

beforeAll(startSettingsWorld);
afterAll(stopSettingsWorld);

describe('the hint switches, through a real session', () => {
  it('start off, without a budget', async () => {
    const response = await get('administrator', TENANT_URL);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      enabled: false,
      monthlyBudgetMicroUsd: 0,
      acceptedStatementVersion: null,
      rowVersion: 1,
    });
    const project = await get('administrator', projectUrl(PROJECT));
    expect(project.json()).toMatchObject({ enabled: false, guestTermsConfirmed: false });
  });

  it.each(OUTSIDERS)('are neither shown to nor changed by the %s', async (name) => {
    for (const url of [TENANT_URL, projectUrl(PROJECT)]) {
      const read = await get(name, url);
      const write = await put(name, url, 1, { enabled: false });
      expect([403, 404], `${name} GET ${url}: ${read.body}`).toContain(read.statusCode);
      expect([403, 404], `${name} PUT ${url}: ${write.body}`).toContain(write.statusCode);
    }
  });

  it('are not turned on before somebody sets a budget', async () => {
    const response = await put('administrator', TENANT_URL, 1, ENABLE);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_BUDGET_REQUIRED' });
  });

  it('are not turned on before the statement is accepted', async () => {
    const response = await put('administrator', TENANT_URL, 1, {
      enabled: true,
      monthlyBudgetMicroUsd: BUDGET,
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_STATEMENT_NOT_ACCEPTED' });
  });

  it('cannot be turned on for a government client', async () => {
    const response = await put(
      'administrator',
      TENANT_URL,
      1,
      { ...ENABLE, monthlyBudgetMicroUsd: BUDGET },
      government,
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_GOVERNMENT_APPROVAL_REQUIRED' });
  });

  it('are not turned on for a project of a government client either', async () => {
    const url = projectUrl(PROJECT);

    const response = await put(
      'administrator',
      url,
      1,
      { enabled: true, guestTermsConfirmed: true },
      government,
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_GOVERNMENT_APPROVAL_REQUIRED' });
  });

  it('are turned on with a budget and the statement, and leave the assistant alone', async () => {
    const response = await put('administrator', TENANT_URL, 1, {
      ...ENABLE,
      monthlyBudgetMicroUsd: BUDGET,
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ enabled: true, rowVersion: 2 });
    const assistant = await get('administrator', '/api/v1/ai-settings/assistant');
    expect(assistant.json()).toMatchObject({ enabled: false, rowVersion: 1 });
  });

  it('turn a project on only with its guest terms confirmed, and keep the confirmation', async () => {
    const url = projectUrl(PROJECT);

    const refused = await put('administrator', url, 1, { enabled: true });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'AI_GUEST_TERMS_MISSING' });

    const on = await put('administrator', url, 1, { enabled: true, guestTermsConfirmed: true });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, guestTermsConfirmed: true, rowVersion: 2 });

    const off = await put('administrator', url, 2, { enabled: false });
    const again = await put('administrator', url, 3, { enabled: true });
    expect(off.statusCode, off.body).toBe(200);
    expect(again.statusCode, again.body).toBe(200);
    const { rows } = await run(
      `select guest_terms_confirmed_by from ai_project_feature_settings
        where project_id = $1 and feature = 'hints'`,
      [PROJECT],
    );
    expect(rows).toEqual([{ guest_terms_confirmed_by: who('administrator').userId }]);
  });

  it('cannot be stored on without the confirmation, whatever the code does', async () => {
    await expect(
      run(
        `update ai_project_feature_settings set guest_terms_confirmed_at = null
          where project_id = $1 and feature = 'hints'`,
        [PROJECT],
      ),
    ).rejects.toThrow(/ai_project_feature_settings_hints_need_guest_terms/u);
  });

  it('are turned off for a government client, whatever was on before', async () => {
    const url = projectUrl(PROJECT);
    const project = (await get('administrator', url)).json<{ rowVersion: number }>();
    const tenant = (await get('administrator', TENANT_URL)).json<{ rowVersion: number }>();

    const offProject = await put(
      'administrator',
      url,
      project.rowVersion,
      { enabled: false },
      government,
    );
    const offTenant = await put(
      'administrator',
      TENANT_URL,
      tenant.rowVersion,
      { enabled: false },
      government,
    );

    for (const response of [offProject, offTenant]) {
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ enabled: false });
    }
  });

  it('are gone with the module `hints`', async () => {
    const without = await startAuthApp(
      { AI_CLIENT_SECTOR: 'commercial' },
      undefined,
      database,
      [],
      (builder) => {
        builder.overrideProvider(MODULE_SWITCHES).useValue(switchesWithOff('hints'));
      },
    );

    for (const url of [TENANT_URL, projectUrl(PROJECT)]) {
      const read = await get('administrator', url, without);
      const write = await put('administrator', url, 1, { enabled: false }, without);
      for (const response of [read, write]) {
        expect(response.statusCode, `${url}: ${response.body}`).toBe(404);
        expect(response.json()).toMatchObject({ code: 'MODULE_DISABLED' });
      }
    }
    const checks = '/api/v1/ai-settings/hints/checks';
    for (const response of [
      await get('administrator', checks, without),
      await put('administrator', `${checks}/R1-01`, undefined, { state: 'killed' }, without),
    ]) {
      expect(response.statusCode, response.body).toBe(404);
      expect(response.json()).toMatchObject({ code: 'MODULE_DISABLED' });
    }
  });

  const projectVersion = async () =>
    (await get('administrator', projectUrl(PROJECT))).json<{ rowVersion: number }>().rowVersion;

  const confirmation = async (): Promise<{ by: string | null }[]> =>
    (
      await run(
        `select guest_terms_confirmed_by as by from ai_project_feature_settings
          where project_id = $1 and feature = 'hints'`,
        [PROJECT],
      )
    ).rows as { by: string | null }[];

  it('keep who confirmed the guest terms first', async () => {
    const url = projectUrl(PROJECT);
    const on = { enabled: true, guestTermsConfirmed: true };

    const again = await put('deputy', url, await projectVersion(), on);

    expect(again.statusCode, again.body).toBe(200);
    expect(await confirmation()).toEqual([{ by: who('administrator').userId }]);
  });

  it('are not changed on a version somebody else has changed since', async () => {
    const stale = (await projectVersion()) - 1;

    const response = await put('administrator', projectUrl(PROJECT), stale, { enabled: false });

    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: 'STALE_VERSION' });
  });

  it('let the guest terms be withdrawn, and then stay off until confirmed again', async () => {
    const url = projectUrl(PROJECT);

    const stillOn = await put('administrator', url, await projectVersion(), {
      enabled: true,
      guestTermsConfirmed: false,
    });
    const off = await put('administrator', url, await projectVersion(), {
      enabled: false,
      guestTermsConfirmed: false,
    });
    const back = await put('administrator', url, await projectVersion(), { enabled: true });

    for (const response of [stillOn, back]) {
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'AI_GUEST_TERMS_MISSING' });
    }
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json()).toMatchObject({ enabled: false, guestTermsConfirmed: false });
    expect(await confirmation()).toEqual([{ by: null }]);
  });

  it.each([
    ['another tenant', FOREIGN_PROJECT],
    ['nobody', randomUUID()],
  ])('do not know a project of %s', async (_label, project) => {
    const url = projectUrl(project);

    const read = await get('administrator', url);
    const write = await put('administrator', url, 1, { enabled: false });

    expect(read.statusCode, read.body).toBe(404);
    expect(write.statusCode, write.body).toBe(404);
  });
});
