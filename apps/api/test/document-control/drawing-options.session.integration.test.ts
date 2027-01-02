/** What the form that adds or sends a drawing offers: real session, tables and row security. */
import { randomUUID } from 'node:crypto';
import type { DrawingOptions } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import { InMemoryObjectStorage, ObjectStorage } from '../../src/platform/storage/index.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { type Person, seatsOn } from '../support/seats.js';

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;
let people: ReturnType<typeof seatsOn>;
const storage = new InMemoryObjectStorage();

const TENANT = randomUUID();
const PROJECT = randomUUID();
const url = `/api/v1/projects/${PROJECT}/drawing-options`;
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
  database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
  });
}, 300_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const names = (options: DrawingOptions) => options.recipients.map((r) => r.organisationId);

describe('the choices of the add-drawing form', () => {
  it('offers the live places and the other companies with a login, never the own one', async () => {
    const author = await signedIn();
    const other = await signedIn();
    await run(
      `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
         created_by, updated_by, deleted_at)
       values ($1, $2, 'plot', 'P', 'Plot', '/P', 0, $3, $3, null),
              ($1, $2, 'plot', 'Q', 'Gone', '/Q', 0, $3, $3, now())`,
      [TENANT, PROJECT, author.person.userId],
    );

    const answer = await author.browser.request('GET', url);

    expect(answer.statusCode, answer.body).toBe(200);
    const options = answer.json<DrawingOptions>();
    expect(options.locations.map((place) => place.path)).toEqual(['/P']);
    expect(names(options)).toContain(other.person.organisationId);
    expect(names(options)).not.toContain(author.person.organisationId);
    // A contractor registers what answers an approval, not design drawings.
    expect(options.drawingTypes).toEqual(['shop_drawing', 'as_built']);
    expect(options.acceptsDxf).toBe(false);
    expect(options.acceptsIfc).toBe(false);
  });

  it('is refused to a person who may not register drawings, and after the role is lost', async () => {
    const author = await signedIn();
    expect((await author.browser.request('GET', url)).statusCode).toBe(200);

    await run(
      `delete from project_member_roles where project_member_id in
       (select id from project_members where participant_id = $1)`,
      [author.person.participantId],
    );

    expect([403, 404]).toContain((await author.browser.request('GET', url)).statusCode);
  });
});
