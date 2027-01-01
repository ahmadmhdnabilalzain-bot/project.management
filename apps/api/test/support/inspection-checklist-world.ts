/** A hosted installation with one project on site: the host, and a contractor who asks. */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

export type Inspections = Awaited<ReturnType<typeof startInspectionWorld>>;

export async function startInspectionWorld() {
  const tenantId = randomUUID();
  const projectId = randomUUID();
  const otherProjectId = randomUUID();
  const fixture = await startMigratedPostgres();
  const database = fixture.createAppDatabase(4);
  const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

  await run(`insert into tenants (id, name) values ($1, 'Host')`, [tenantId]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $3, 'Tower', 'TWR'), ($2, $3, 'Villas', 'VIL')`,
    [projectId, otherProjectId, tenantId],
  );
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [tenantId, projectId],
  );

  const company = async (partyType: string, role: string): Promise<Person> => {
    const person = await seatsOn(run, tenantId).seat(projectId);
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
  };
  const engineer = await company('main_contractor', 'project_manager');
  const host = await company('developer', 'developer_representative');
  await run(`update organisations set tenant_owned = true where id = $1`, [host.organisationId]);
  // Each keeps forms: the host for the installation, the contractor for its own company.
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, case when user_id = $1 then 'tenant_admin' else 'organisation_admin' end
       from memberships where user_id in ($1, $2)`,
    [host.userId, engineer.userId],
  );

  const app: StartedAuthApp = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
    },
    undefined,
    database,
  );
  const node = async (table: 'wbs_nodes' | 'location_nodes', type: string, code: string) => {
    const { rows } = await run(
      `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
         created_by, updated_by)
       values ($1, $2, $3, $4, $4, '/' || $4, 0, $5, $5) returning id`,
      [tenantId, projectId, type, code, engineer.userId],
    );
    return (rows[0] as { id: string }).id;
  };
  const where = {
    wbsNodeId: await node('wbs_nodes', 'project', 'P'),
    locationNodeId: await node('location_nodes', 'building', 'B1'),
    noItpReason: 'No plan point covers this pour.',
  };

  const browsers = new Map<Person, Browser>();
  const as = async (person: Person) => {
    const held = browsers.get(person);
    if (held !== undefined) return held;
    const browser = new Browser(app);
    await browser.signIn(person.subject);
    browsers.set(person, browser);
    return browser;
  };
  const request = async (
    person: Person,
    method: 'POST' | 'PUT',
    url: string,
    body: object,
    version?: number,
  ) =>
    (await as(person)).request(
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
  const base = `/api/v1/projects/${projectId}`;

  return {
    tenantId,
    projectId,
    otherProjectId,
    app,
    run,
    engineer,
    host,
    where,
    /** A write on the project. */
    send: (person: Person, method: 'POST' | 'PUT', url: string, body: object, version?: number) =>
      request(person, method, `${base}${url}`, body, version),
    /** A write on the company's own records, outside any project. */
    company: (
      person: Person,
      method: 'POST' | 'PUT',
      url: string,
      body: object,
      version?: number,
    ) => request(person, method, `/api/v1${url}`, body, version),
    get: async (person: Person, url: string) => (await as(person)).request('GET', `${base}${url}`),
    stop: async () => {
      await closeAuthApps();
      await fixture.stop();
    },
  };
}
