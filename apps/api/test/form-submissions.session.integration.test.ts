/**
 * Filling in a form (M18-3a, design forms-builder §4.2), with real sessions: a draft is saved, signed
 * and submitted, a correction makes a new revision, another company sees nothing, and the database
 * keeps what was submitted.
 */
import {
  type FormSubmissionDetail,
  formChoiceListSchema,
  formSignatureChallengeResponseSchema,
  formSubmissionDetailSchema,
  formSubmissionListSchema,
} from '@pm/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SystemFormSeeder } from '../src/modules/forms/seed/system-form-seeder.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const FORM = 'hse.housekeeping_weekly';

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let filler: Person;
let rival: Person;
let consultant: Person;
let client: Person;
let place: string;
const browsers = new Map<Person, Browser>();

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function as(person: Person): Promise<Browser> {
  const held = browsers.get(person);
  if (held !== undefined) return held;
  const browser = new Browser(app);
  // Signed in an hour ago: signing asks to sign in again.
  await browser.signIn(person.subject, '/', Math.floor(Date.now() / 1000) - 3_600);
  browsers.set(person, browser);
  return browser;
}

async function stepUp(person: Person): Promise<void> {
  const browser = await as(person);
  const start = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/forms');
  expect(start.statusCode, start.body).toBe(302);
  const target = new URL(String(start.headers.location));
  const code = app.idp.issueCode({
    sub: person.subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(302);
}

async function company(partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
  return person;
}

async function send(
  person: Person,
  method: 'POST' | 'PUT',
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const browser = await as(person);
  return browser.request(
    method,
    `${BASE}${url}`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${key}"`,
      ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
    },
    undefined,
    body,
  );
}

const get = async (person: Person, url: string) =>
  (await as(person)).request('GET', `${BASE}${url}`);

const read = async (person: Person, id: string): Promise<FormSubmissionDetail> => {
  const response = await get(person, `/form-submissions/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return formSubmissionDetailSchema.strict().parse(response.json());
};

const code = (response: { json: () => unknown }): unknown =>
  (response.json() as { code?: unknown }).code;

async function versionId(person: Person, key = FORM): Promise<string> {
  const response = await get(person, '/form-choices');
  expect(response.statusCode, response.body).toBe(200);
  const found = formChoiceListSchema.parse(response.json()).items.find((item) => item.key === key);
  if (found === undefined) throw new Error(`No ${key} among the choices.`);
  return found.versionId;
}

const answers = (over: Record<string, unknown> = {}) => ({
  area: { lbsNodeId: place },
  inspected_on: '2026-01-05',
  walkways_clear: { value: 'yes' },
  exits_fire_points_clear: { value: 'yes' },
  extinguishers_reachable: { value: 'no', note: 'One is blocked by blocks.' },
  waste_removed: { value: 'yes' },
  flammables_stored: { value: 'yes' },
  materials_stacked: { value: 'yes' },
  cables_routed: { value: 'yes' },
  nails_removed: { value: 'yes' },
  lighting_adequate: { value: 'yes' },
  welfare_clean: { value: 'yes' },
  shade_water: { value: 'na', note: 'Winter.' },
  ...over,
});

async function draft(values: object = {}): Promise<FormSubmissionDetail> {
  const response = await send(filler, 'POST', '/form-submissions', {
    versionId: await versionId(filler),
    values,
  });
  expect(response.statusCode, response.body).toBe(201);
  return formSubmissionDetailSchema.parse(response.json());
}

const signature = (challengeId: string) => ({
  challengeId,
  localeShown: 'en',
  mark: { kind: 'none', sha256: null },
  client: {
    appVersion: '1.0.0',
    platformClass: 'phone',
    browserFamily: 'chromium',
    osFamily: 'android',
    installId: 'install-1',
    deviceTime: new Date().toISOString(),
  },
});

async function challenge(id: string, version: number) {
  return send(filler, 'POST', `/form-submissions/${id}/signature-challenges`, {}, version);
}

/** Signs in again, is shown what is signed, and submits it. */
async function submit(id: string): Promise<FormSubmissionDetail> {
  await stepUp(filler);
  const { rowVersion } = await read(filler, id);
  const shown = await challenge(id, rowVersion);
  expect(shown.statusCode, shown.body).toBe(201);
  const { challengeId } = formSignatureChallengeResponseSchema.parse(shown.json());
  const response = await send(
    filler,
    'POST',
    `/form-submissions/${id}/submit`,
    { signature: signature(challengeId) },
    rowVersion,
  );
  expect(response.statusCode, response.body).toBe(200);
  return formSubmissionDetailSchema.parse(response.json());
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  filler = await company('main_contractor', 'project_manager');
  rival = await company('enabling_contractor', 'project_manager');
  consultant = await company('lead_consultant', 'resident_engineer');
  client = await company('developer', 'developer_representative');
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
    },
    undefined,
    database,
  );
  // The developer hosts the installation, so its forms serve every project.
  await run(`update organisations set tenant_owned = true where id = $1`, [client.organisationId]);
  await app.app.get(SystemFormSeeder).seed({ tenantId: TENANT, hostOrgId: client.organisationId });
  const { rows } = await run(
    `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'building', 'B1', 'Block 1', '/B1', 0, $3, $3) returning id`,
    [TENANT, PROJECT, filler.userId],
  );
  place = (rows[0] as { id: string }).id;
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

/** Narrows the filler's seat, as the company's administrator does for a trade or an area. */
const limitFiller = (disciplines: unknown, locations: unknown) =>
  run(
    `update project_member_roles set abac_conditions =
       jsonb_build_object('disciplines', $2::jsonb, 'locations', $3::jsonb) where project_member_id in
       (select id from project_members where user_id = $1)`,
    [filler.userId, JSON.stringify(disciplines), JSON.stringify(locations)],
  );

/** Another building, made once. */
let third: Promise<string> | undefined;
const blockThree = (): Promise<string> =>
  (third ??= run(
    `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'building', 'B3', 'Block 3', '/B3', 0, $3, $3) returning id`,
    [TENANT, PROJECT, filler.userId],
  ).then(({ rows }) => (rows[0] as { id: string }).id));

describe('a person limited to a trade or to part of the site', () => {
  afterAll(() => limitFiller('all', 'all'));

  it('fills_in_and_submits_a_form_when_limited_to_a_trade', async () => {
    await limitFiller(['civil'], 'all');
    const made = await draft(answers());
    const submitted = await submit(made.id);
    expect(submitted).toMatchObject({ status: 'submitted', revisionNo: 1 });
    const log = formSubmissionListSchema.parse((await get(filler, '/form-submissions')).json());
    expect(log.items.map((item) => item.id)).toContain(made.id);
  });

  it('keeps_a_draft_without_a_place_and_submits_only_with_one_of_their_own', async () => {
    const elsewhere = await blockThree();
    await limitFiller('all', [place]);
    const made = await draft({ walkways_clear: { value: 'yes' } });
    const put = (values: object, version: number) =>
      send(filler, 'PUT', `/form-submissions/${made.id}/values`, { values }, version);
    const { area: _area, ...unplaced } = answers();
    const saved = await put(unplaced, made.rowVersion);
    expect(saved.statusCode, saved.body).toBe(200);
    const abroad = await put(
      answers({ area: { lbsNodeId: elsewhere } }),
      formSubmissionDetailSchema.parse(saved.json()).rowVersion,
    );
    expect(abroad.statusCode, abroad.body).toBe(403);
    const placed = await put(answers(), formSubmissionDetailSchema.parse(saved.json()).rowVersion);
    expect(placed.statusCode, placed.body).toBe(200);
    expect(await submit(made.id)).toMatchObject({ status: 'submitted' });
  });

  it('does_not_drop_a_correction_back_into_a_place_outside_their_limit', async () => {
    await limitFiller('all', 'all');
    const first = await submit((await draft(answers())).id);
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${first.id}/correct`,
      { reason: 'Wrong block.' },
      first.rowVersion,
    );
    const { area: _area, ...unplaced } = answers();
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${first.id}/values`,
      { values: unplaced },
      formSubmissionDetailSchema.parse(opened.json()).rowVersion,
    );
    await limitFiller('all', [randomUUID(), await blockThree()]);
    const dropped = await send(
      filler,
      'POST',
      `/form-submissions/${first.id}/drop-correction`,
      {},
      formSubmissionDetailSchema.parse(saved.json()).rowVersion,
    );
    expect(dropped.statusCode, dropped.body).toBe(403);
  });
});

describe('filling in a form', () => {
  it('offers_the_current_version_only_to_the_kinds_of_company_the_form_names', async () => {
    const offered = formChoiceListSchema.parse((await get(filler, '/form-choices')).json());
    expect(offered.items.map((item) => item.key)).toContain(FORM);
    expect(offered.items.every((item) => item.needsSignature)).toBe(true);
    for (const other of [consultant, client]) {
      const response = await get(other, '/form-choices');
      if (response.statusCode === 200) expect(response.json()).toEqual({ items: [] });
      else expect([403, 404]).toContain(response.statusCode);
    }
  });

  it('keeps_a_half_filled_draft_and_takes_the_rest_later', async () => {
    const made = await draft({ walkways_clear: { value: 'yes' } });
    expect(made).toMatchObject({ status: 'draft', revisionNo: 0, isMine: true, revisions: [] });
    expect(made.ref).toContain('FRM');
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: answers() },
      made.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    const after = formSubmissionDetailSchema.parse(saved.json());
    expect(after.values).toEqual(answers());
    expect(after.locationNodeId).toBe(place);
    // The version the person was looking at is gone.
    const stale = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: answers() },
      made.rowVersion,
    );
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it('refuses_a_wrong_answer_a_price_a_typed_signature_and_a_foreign_place', async () => {
    const made = await draft();
    const save = (values: object) =>
      send(filler, 'PUT', `/form-submissions/${made.id}/values`, { values }, made.rowVersion);
    const wrong = await save({ walkways_clear: { value: 'maybe' } });
    expect(wrong.statusCode, wrong.body).toBe(400);
    const priced = await save({ walkways_clear: { value: 'no', note: 'Costs AED 5,000.' } });
    expect(priced.statusCode, priced.body).toBe(422);
    expect(code(priced)).toBe('MONEY_IN_TEXT');
    const signed = await save({ inspector_signature: { signatureEventId: randomUUID() } });
    expect(signed.statusCode, signed.body).toBe(400);
    const elsewhere = await save({ area: { lbsNodeId: randomUUID() } });
    expect(elsewhere.statusCode, elsewhere.body).toBe(422);
    expect(code(elsewhere)).toBe('REFERENCE_INVALID');
    const file = await save({ walkways_clear: { value: 'no', note: 'x', photos: [randomUUID()] } });
    expect(file.statusCode, file.body).toBe(422);
  });

  it('is_not_submitted_unfinished_or_without_a_signature', async () => {
    const half = await draft({ walkways_clear: { value: 'yes' } });
    await stepUp(filler);
    const unfinished = await challenge(half.id, half.rowVersion);
    expect(unfinished.statusCode, unfinished.body).toBe(400);

    const whole = await draft(answers());
    const unsigned = await send(
      filler,
      'POST',
      `/form-submissions/${whole.id}/submit`,
      {},
      whole.rowVersion,
    );
    expect(unsigned.statusCode, unsigned.body).toBe(422);
    expect(code(unsigned)).toBe('SIGNATURE_REQUIRED');
    expect((await read(filler, whole.id)).status).toBe('draft');
  });

  it('is_signed_and_submitted_and_then_no_longer_changes', async () => {
    const made = await draft(answers());
    const submitted = await submit(made.id);
    expect(submitted).toMatchObject({ status: 'submitted', revisionNo: 1 });
    expect(submitted.revisions).toHaveLength(1);
    expect(submitted.revisions[0]?.signatureEventId).not.toBeNull();
    expect(submitted.revisions[0]?.values).toEqual(answers());

    const changed = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: answers() },
      submitted.rowVersion,
    );
    expect(changed.statusCode, changed.body).toBe(422);
    expect(code(changed)).toBe('FORM_SUBMISSION_LOCKED');

    for (const sql of [
      `update form_submission_revisions set values = '{}' where submission_id = $1`,
      `delete from form_submission_revisions where submission_id = $1`,
    ]) {
      await expect(run(sql, [made.id])).rejects.toThrow(/never changes/);
    }
    await expect(
      run(`update form_submissions set ref = 'X' where id = $1`, [made.id]),
    ).rejects.toThrow(/never change/);
    for (const change of ['location_node_id = null', "submitted_at = now() - interval '1 day'"]) {
      await expect(
        run(`update form_submissions set ${change} where id = $1`, [made.id]),
      ).rejects.toThrow(/of a submitted form never changes/);
    }
  });

  it('drops_a_correction_and_leaves_what_was_signed', async () => {
    const first = await submit((await draft(answers())).id);
    const act = (verb: string, body: object, version: number) =>
      send(filler, 'POST', `/form-submissions/${first.id}/${verb}`, body, version);
    const nothing = await act('drop-correction', {}, first.rowVersion);
    expect(nothing.statusCode, nothing.body).toBe(422);
    const opened = await act('correct', { reason: 'Wrong block.' }, first.rowVersion);
    const reopened = formSubmissionDetailSchema.parse(opened.json());
    const { area: _area, ...unplaced } = answers({ walkways_clear: { value: 'no', note: 'x' } });
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${first.id}/values`,
      { values: unplaced },
      reopened.rowVersion,
    );
    const dropped = await act(
      'drop-correction',
      {},
      formSubmissionDetailSchema.parse(saved.json()).rowVersion,
    );
    expect(dropped.statusCode, dropped.body).toBe(200);
    const after = formSubmissionDetailSchema.parse(dropped.json());
    expect(after).toMatchObject({
      status: 'submitted',
      revisionNo: 1,
      values: answers(),
      locationNodeId: place,
      submittedAt: first.submittedAt,
    });
    expect(after.revisions).toEqual(first.revisions);
  });

  it('opens_no_correction_on_a_version_retired_too_long_ago', async () => {
    const first = await submit((await draft(answers())).id);
    // The database retires a version once and stamps it now; the test moves the clock of that stamp.
    const versions = async (sql: string, values: unknown[]) => {
      await run('alter table form_version disable trigger user');
      await run(sql, values);
      await run('alter table form_version enable trigger user');
    };
    const retired = (days: number) =>
      versions(
        `update form_version set status = 'retired', retired_at = now() - make_interval(days => $2),
           retired_by = $3, status_reason = 'Old' where id = $1`,
        [first.versionId, days, client.userId],
      );
    const open = (version: number) =>
      send(filler, 'POST', `/form-submissions/${first.id}/correct`, { reason: 'Late.' }, version);
    try {
      await retired(31);
      const refused = await open(first.rowVersion);
      expect(refused.statusCode, refused.body).toBe(422);
      expect(code(refused)).toBe('FORM_VERSION_RETIRED');
      await retired(29);
      const opened = await open(first.rowVersion);
      expect(opened.statusCode, opened.body).toBe(200);
    } finally {
      await versions(
        `update form_version set status = 'published', retired_at = null, retired_by = null,
           status_reason = null where id = $1`,
        [first.versionId],
      );
    }
  });

  it('does_not_take_the_signature_asked_for_another_form', async () => {
    const signed = await draft(answers());
    const other = await draft(answers({ walkways_clear: { value: 'no', note: 'Blocked.' } }));
    await stepUp(filler);
    const shown = await challenge(other.id, other.rowVersion);
    const { challengeId } = formSignatureChallengeResponseSchema.parse(shown.json());
    const response = await send(
      filler,
      'POST',
      `/form-submissions/${signed.id}/submit`,
      { signature: signature(challengeId) },
      signed.rowVersion,
    );
    expect(response.statusCode, response.body).toBe(404);
    expect((await read(filler, signed.id)).status).toBe('draft');
  });

  it('is_corrected_by_a_new_revision_that_keeps_the_first', async () => {
    const made = await draft(answers());
    const first = await submit(made.id);
    const key = randomUUID();
    const open = () =>
      send(
        filler,
        'POST',
        `/form-submissions/${made.id}/correct`,
        { reason: 'The extinguisher was moved.' },
        first.rowVersion,
        key,
      );
    const opened = await open();
    expect(opened.statusCode, opened.body).toBe(200);
    // A repeated request with the same key is answered, not run again.
    const again = await open();
    expect(again.statusCode, again.body).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');

    const reopened = await read(filler, made.id);
    expect(reopened).toMatchObject({ status: 'draft', revisionNo: 1 });
    const better = answers({ extinguishers_reachable: { value: 'yes' } });
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: better },
      reopened.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    const second = await submit(made.id);
    expect(second).toMatchObject({ status: 'submitted', revisionNo: 2, ref: first.ref });
    expect(second.revisions.map((revision) => revision.correctionReason)).toEqual([
      null,
      'The extinguisher was moved.',
    ]);
    expect(second.revisions[0]?.values).toEqual(answers());
    expect(second.revisions[1]?.values).toEqual(better);
  });

  it('shows_another_company_nothing', async () => {
    const made = await submit((await draft(answers())).id);
    for (const other of [rival, consultant, client]) {
      const one = await get(other, `/form-submissions/${made.id}`);
      expect([403, 404], one.body).toContain(one.statusCode);
      const log = await get(other, '/form-submissions');
      if (log.statusCode === 200) {
        expect(formSubmissionListSchema.parse(log.json()).items).toEqual([]);
      } else {
        expect([403, 404]).toContain(log.statusCode);
      }
    }
    const mine = formSubmissionListSchema.parse((await get(filler, '/form-submissions')).json());
    expect(mine.items.map((item) => item.id)).toContain(made.id);
  });

  it('keeps_the_version_it_was_started_on_and_refuses_a_revoked_one', async () => {
    const made = await draft(answers());
    // One signed by an earlier test: signing once more here would meet the rate limit.
    const log = formSubmissionListSchema.parse(
      (await get(filler, '/form-submissions?status=submitted&limit=100')).json(),
    );
    const [earlier] = log.items.filter((item) => item.definitionId === made.definitionId);
    const signed = await read(filler, earlier?.id ?? '');
    await run(
      `update form_version set status = 'revoked', revoked_at = now(), revoked_by = $2,
         status_reason = 'Wrong' where id = $1`,
      [made.versionId, client.userId],
    );
    const refused = await send(
      filler,
      'POST',
      `/form-submissions/${made.id}/submit`,
      {},
      made.rowVersion,
    );
    expect(refused.statusCode, refused.body).toBe(422);
    expect(code(refused)).toBe('FORM_VERSION_REVOKED');
    const correction = await send(
      filler,
      'POST',
      `/form-submissions/${signed.id}/correct`,
      { reason: 'Too late.' },
      signed.rowVersion,
    );
    expect(correction.statusCode, correction.body).toBe(422);
    expect(code(correction)).toBe('FORM_VERSION_REVOKED');
  });
});
