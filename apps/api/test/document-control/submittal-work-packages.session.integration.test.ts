import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { type Person, seatsOn } from '../support/seats.js';

/**
 * The work packages a submittal may name, for a signed-in person: the real session source, tables
 * and row security, with the Progress module switched off.
 */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
/** Still at appointment: nothing can be submitted yet. */
const EARLY_PROJECT = randomUUID();
const base = `/api/v1/projects/${PROJECT}`;
const choices = `${base}/submittal-work-packages`;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

interface Item {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string | null;
  parents: { code: string; nameEn: string; nameAr: string | null }[];
}
interface Page {
  data: Item[];
  page: { limit: number; nextCursor: string | null };
}

/** A new company of the given kind on a project, its person holding that one role, signed in. */
async function signedIn(role: string, partyType = 'main_contractor', project = PROJECT) {
  const person: Person = await people.seat(project);
  await run(`update organisations set party_types = array[$2::text] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2 where project_member_id in
       (select id from project_members where participant_id = $1)`,
    [person.participantId, role],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

type SignedIn = Awaited<ReturnType<typeof signedIn>>;

const createSubmittal = (who: SignedIn, wbsNodeId: string) =>
  who.browser.request(
    'POST',
    `${base}/submittals`,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    { kind: 'shop_drawing', titleEn: 'Slab reinforcement', wbsNodeId },
  );

async function page(who: SignedIn, query = ''): Promise<Page> {
  const response = await who.browser.request('GET', `${choices}${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Page>();
}

/** Writes one node and returns its id. */
async function node(
  project: string,
  author: string,
  values: {
    code: string;
    path: string;
    type: 'project' | 'package' | 'activity';
    parent?: string;
    nameAr?: string;
    archived?: boolean;
  },
) {
  const id = randomUUID();
  await run(
    `insert into wbs_nodes (id, tenant_id, project_id, parent_id, node_type, code, name_en,
       name_ar, path, depth, created_by, updated_by, deleted_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12)`,
    [
      id,
      TENANT,
      project,
      values.parent ?? null,
      values.type,
      values.code,
      `Name ${values.code}`,
      values.nameAr ?? null,
      values.path,
      values.path.split('/').length - 2,
      author,
      values.archived === true ? new Date() : null,
    ],
  );
  return id;
}

let controller: SignedIn;
type Seeded =
  'root' | 'sibling' | 'structure' | 'slabs' | 'task' | 'level' | 'archived' | 'elsewhere';
let ids: Record<Seeded, string>;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name, code) values ($1, $3, 'Tower', 'TWR1'),
       ($2, $3, 'Mall', 'MAL1'), ($4, $3, 'Plot', 'PLT1')`,
    [PROJECT, OTHER_PROJECT, TENANT, EARLY_PROJECT],
  );
  people = seatsOn(run, TENANT);
  // The stage gate keeps submittals closed before construction.
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  database = fixture.createAppDatabase(4);
  // `programme` needs `progress`, so the two are switched off together.
  app = await startAuthApp({ MODULES_DISABLED: 'progress,programme' }, undefined, database);
  controller = await signedIn('contractor_document_controller');

  const author = controller.person.userId;
  const root = await node(PROJECT, author, { code: 'TWR', path: '/TWR', type: 'project' });
  // Written out of tree order, so that only the query can put them in it.
  const sibling = await node(PROJECT, author, {
    code: 'ST-2',
    path: '/TWR/ST-2',
    type: 'package',
    parent: root,
  });
  const structure = await node(PROJECT, author, {
    code: 'ST',
    path: '/TWR/ST',
    type: 'package',
    parent: root,
    nameAr: 'الهيكل',
  });
  const slabs = await node(PROJECT, author, {
    code: 'L1',
    path: '/TWR/ST/L1',
    type: 'package',
    parent: structure,
  });
  ids = {
    root,
    sibling,
    structure,
    slabs,
    task: await node(PROJECT, author, {
      code: 'PR-1',
      path: '/TWR/ST/PR-1',
      type: 'activity',
      parent: structure,
    }),
    level: await node(PROJECT, author, {
      code: 'L1',
      path: '/TWR/ST-2/L1',
      type: 'package',
      parent: sibling,
    }),
    archived: await node(PROJECT, author, {
      code: 'OLD',
      path: '/TWR/OLD',
      type: 'package',
      parent: root,
      archived: true,
    }),
    elsewhere: await node(OTHER_PROJECT, author, { code: 'MAL', path: '/MAL', type: 'project' }),
  };
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the work packages a submittal may name', () => {
  it.each(['main_contractor', 'enabling_contractor'])(
    'lists id, code and names for a document controller of a %s',
    async (type) => {
      // This role may read neither progress nor the work breakdown.
      const who = await signedIn('contractor_document_controller', type);

      const listed = await page(who);

      const structure = { code: 'ST', nameEn: 'Name ST', nameAr: 'الهيكل' };
      // The packages only: the root is the project itself and an activity is a step of a package.
      expect(listed.data).toEqual([
        { id: ids.structure, ...structure, parents: [] },
        // Two packages with one code, told apart by what they are part of.
        { id: ids.slabs, code: 'L1', nameEn: 'Name L1', nameAr: null, parents: [structure] },
        // A sibling whose code starts like `ST` does not come between it and its children.
        { id: ids.sibling, code: 'ST-2', nameEn: 'Name ST-2', nameAr: null, parents: [] },
        {
          id: ids.level,
          code: 'L1',
          nameEn: 'Name L1',
          nameAr: null,
          parents: [{ code: 'ST-2', nameEn: 'Name ST-2', nameAr: null }],
        },
      ]);
      expect(listed.page).toEqual({ limit: 50, nextCursor: null });
      expect((await who.browser.request('GET', `${base}/progress/nodes`)).statusCode).not.toBe(200);
    },
  );

  it('are exactly those the server accepts on a submittal', async () => {
    const listed = await page(controller);

    for (const { id } of listed.data) {
      const accepted = await createSubmittal(controller, id);
      expect(accepted.statusCode, accepted.body).toBe(201);
    }
    for (const id of [ids.root, ids.task, ids.archived, ids.elsewhere]) {
      const refused = await createSubmittal(controller, id);
      expect(refused.statusCode, refused.body).toBe(422);
      expect(refused.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
      expect(listed.data.map((item) => item.id)).not.toContain(id);
    }
  });

  it.each([
    ['st', ['ST', 'L1', 'ST-2', 'L1']],
    ['st/l1', ['L1']],
    ['st-2/', ['L1']],
    ['name st-', ['ST-2']],
    ['الهيك', ['ST']],
    // The project is part of every path, so its code finds nothing.
    ['twr', []],
    ['%_', []],
  ])('are found by code, name or path: %s', async (q, codes) => {
    const listed = await page(controller, `?q=${encodeURIComponent(q)}`);

    expect(listed.data.map((item) => item.code)).toEqual(codes);
  });

  it('pages in one stable order behind a signed cursor that belongs to its search', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const after: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
      const next: Page = await page(controller, `?limit=1${after}`);
      seen.push(...next.data.map((item) => item.code));
      cursor = next.page.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual(['ST', 'L1', 'ST-2', 'L1']);

    const first = await controller.browser.request('GET', `${choices}?limit=1`);
    expect(first.headers.link).toContain('rel="next"');
    // The next page is of the same kind of node as this one, which the cursor is bound to.
    expect(first.headers.link).toContain('nodeType=package');
    const stolen = encodeURIComponent(first.json<Page>().page.nextCursor ?? '');
    for (const query of [`?q=name&cursor=${stolen}`, '?cursor=not-ours', '?limit=201', '?q=a']) {
      const response = await controller.browser.request('GET', `${choices}${query}`);
      expect(response.statusCode, `${query} ${response.body}`).toBe(400);
    }
  });

  it.each([
    // Refused as the other submittal writes are: hidden from one, forbidden to the other.
    ['resident_engineer', 'lead_consultant', 404],
    ['developer_representative', 'developer', 403],
  ])('are not for a %s of a %s', async (role, type, status) => {
    const who = await signedIn(role, type);

    const response = await who.browser.request('GET', choices);

    expect(response.statusCode, response.body).toBe(status);
    expect(response.body).not.toContain('Name ');
  });

  it('are refused while the stage of the project accepts no submittal', async () => {
    const who = await signedIn('contractor_document_controller', 'main_contractor', EARLY_PROJECT);

    const response = await who.browser.request(
      'GET',
      `/api/v1/projects/${EARLY_PROJECT}/submittal-work-packages`,
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'STAGE_GATE_CLOSED' });
  });

  it('are not for a suspended company', async () => {
    const who = await signedIn('contractor_document_controller');
    await run(`update participants set status = 'suspended' where id = $1`, [
      who.person.participantId,
    ]);

    const response = await who.browser.request('GET', choices);

    expect(response.statusCode, response.body).toBe(403);
    expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
    expect(response.body).not.toContain('Name ');
  });

  it('are not for a company of another project', async () => {
    const who = await signedIn('contractor_document_controller', 'main_contractor', OTHER_PROJECT);

    const response = await who.browser.request('GET', choices);

    expect(response.statusCode, response.body).toBe(404);
    expect(response.body).not.toContain('Name ');
  });
});
