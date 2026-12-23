/** The number and revision printed on a sheet: information only, seen by those given the revision. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { type Person, seatsOn } from '../support/seats.js';

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const base = `/api/v1/projects/${PROJECT}/drawings`;
const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

interface SignedIn {
  readonly person: Person;
  readonly browser: Browser;
}

/** A new company on the project, its person holding `role` beside the seat, signed in. */
async function signedIn(role = 'contractor_document_controller'): Promise<SignedIn> {
  const person = await people.seat(PROJECT);
  await run(
    `delete from project_member_roles where project_member_id in
    (select id from project_members where participant_id = $1)`,
    [person.participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key)
     select tenant_id, id, $2 from project_members where participant_id = $1`,
    [person.participantId, role],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

const post = (who: SignedIn, url: string, payload: object, headers: Record<string, string> = {}) =>
  who.browser.request(
    'POST',
    url,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"`, ...headers },
    undefined,
    payload,
  );

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR1')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'design', 'opening', 'Design under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
}, 300_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

interface Row {
  readonly id: string;
  readonly ref: string;
  readonly sheetNumber: string | null;
}

async function drawingWith(author: SignedIn, sheet: object) {
  const body = { titleEn: 'Plan', disciplineCode: 'ARC', drawingType: 'shop_drawing' };
  const drawing = await post(author, base, body);
  expect(drawing.statusCode, drawing.body).toBe(201);
  const { id, ref } = drawing.json<{ id: string; ref: string }>();
  const revision = await post(author, `${base}/${id}/revisions`, {
    reasonForIssue: 'Issue',
    ...sheet,
  });
  return { id, ref, revision };
}

const row = async (who: SignedIn, id: string) => {
  const answer = await who.browser.request('GET', `${base}?limit=200`);
  return answer.json<{ data: Row[] }>().data.find((found) => found.id === id);
};
const search = async (who: SignedIn, words: string) => {
  const answer = await who.browser.request('GET', `${base}?q=${encodeURIComponent(words)}`);
  return answer.json<{ data: Row[] }>().data.map((found) => found.id);
};

describe('the number printed on a sheet', () => {
  it('is kept on the revision, shown beside ours and found by the search', async () => {
    const author = await signedIn();

    const { id, ref, revision } = await drawingWith(author, {
      sheetNumber: ' HV-220/7 ',
      sheetRevision: 'B',
    });

    expect(revision.statusCode, revision.body).toBe(201);
    expect(revision.json()).toMatchObject({ sheetNumber: 'HV-220/7', sheetRevision: 'B' });
    // Ours stays as the system gives it.
    expect(revision.json<{ code: string }>().code).not.toBe('B');
    expect(await row(author, id)).toMatchObject({ ref, sheetNumber: 'HV-220/7' });
    expect(await search(author, 'hv-220/7')).toContain(id);
    const detail = await author.browser.request('GET', `${base}/${id}`);
    expect(detail.json()).toMatchObject({
      sheetNumber: 'HV-220/7',
      revisions: [{ sheetNumber: 'HV-220/7', sheetRevision: 'B' }],
    });
  });

  it('may be the same on two drawings, and may be left out', async () => {
    const author = await signedIn();

    const first = await drawingWith(author, { sheetNumber: 'DUP-1' });
    const second = await drawingWith(author, { sheetNumber: 'DUP-1' });
    const none = await drawingWith(author, {});

    expect([first.revision.statusCode, second.revision.statusCode]).toEqual([201, 201]);
    expect(await search(author, 'DUP-1')).toEqual(expect.arrayContaining([first.id, second.id]));
    expect(none.revision.json()).toMatchObject({ sheetNumber: null, sheetRevision: null });
  });

  it('is neither shown nor found to a company that was not given the revision', async () => {
    const author = await signedIn();
    const stranger = await signedIn();

    const { id } = await drawingWith(author, { sheetNumber: 'SECRET-77' });

    // The register lists the drawing to the whole project; the revision is not theirs.
    expect(await row(stranger, id)).toMatchObject({ sheetNumber: null });
    expect(await search(stranger, 'SECRET-77')).toEqual([]);
  });

  it.each([
    ['too long', { sheetNumber: 'x'.repeat(61) }, 400, 'VALIDATION_FAILED'],
    ['empty', { sheetRevision: '  ' }, 400, 'VALIDATION_FAILED'],
    ['an amount of money', { sheetNumber: 'AED 250,000' }, 422, 'MONEY_IN_TEXT'],
  ])('is refused when it is %s', async (_what, sheet, status, code) => {
    const author = await signedIn();

    const { revision } = await drawingWith(author, sheet);

    expect(revision.statusCode, revision.body).toBe(status);
    expect(revision.json()).toMatchObject({ code });
  });
});
