import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { seedStaffDocumentCatalogue } from '../../src/modules/staff-documents/index.js';
import { Database } from '../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

/**
 * One installation with a project, and signed-in browsers of its companies, for the tests of the
 * routes of a company's own papers. The roles are the ones the session source reads from the
 * database.
 */

export const NUMBER = 'X7731905';
export const NAME = 'Canary Worker Name';

export interface Body {
  readonly id: string;
  readonly code: string;
  readonly rowVersion: number;
  readonly state: string;
  readonly status: string;
  readonly numberMask: string | null;
  readonly fullName: string;
  readonly residencyRegime?: string;
  readonly employerOrganisationId: string;
  readonly companyOrganisationId: string;
  readonly referenceNo: string | null;
  readonly issuer: string | null;
  readonly data: readonly Body[];
}

export type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** One signed-in company and the paths of its papers. */
export class Company {
  constructor(
    private readonly browser: Browser,
    readonly who: Person,
  ) {}

  path(rest: string, organisationId = this.who.organisationId): string {
    return `/api/v1/organisations/${organisationId}/${rest}`;
  }

  async call(method: Method, url: string, headers: Record<string, string> = {}, body?: object) {
    const sent = method === 'GET' ? {} : { 'x-pm-csrf': '1', origin: ORIGIN, ...headers };
    const reply = await this.browser.request(method, url, sent, undefined, body);
    return {
      status: reply.statusCode,
      headers: reply.headers,
      text: reply.body,
      body: reply.body === '' ? ({} as Body) : reply.json<Body>(),
    };
  }

  get = (rest: string) => this.call('GET', this.path(rest));
  post = (rest: string, body: object, key: string = randomUUID()) =>
    this.call('POST', this.path(rest), { 'idempotency-key': `"${key}"` }, body);
  command = (rest: string, version: number, key: string = randomUUID()) =>
    this.call(
      'POST',
      this.path(rest),
      { 'idempotency-key': `"${key}"`, 'if-match': `"${String(version)}"` },
      {},
    );
  patch = (rest: string, version: number, body: object) =>
    this.call('PATCH', this.path(rest), { 'if-match': `"${String(version)}"` }, body);
}

export async function startCompanyPapers(
  /** Providers a test stands in for, such as the file store. */
  override?: Parameters<typeof startAuthApp>[4],
) {
  const tenantId = randomUUID();
  const projectId = randomUUID();
  const lines: string[] = [];
  const fixture: MigratedPostgres = await startMigratedPostgres();
  const database = fixture.createAppDatabase(4);
  const run = <T extends object>(text: string, values: unknown[] = []) =>
    fixture.adminPool.query<T>(text, values);
  const scalar = async (text: string, values: unknown[] = []) =>
    (await run<{ value: string }>(text, values)).rows[0]?.value ?? '';

  await run(`insert into tenants (id, name) values ($1, 'Host')`, [tenantId]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    projectId,
    tenantId,
  ]);
  const provisioning = new Database(fixture.adminPool, 10_000, { requireRestrictedRole: false });
  await provisioning.withTenant(tenantId, (tx) => seedStaffDocumentCatalogue(tx, tenantId));
  const people = seatsOn(run, tenantId);
  const app: StartedAuthApp = await startAuthApp(
    {
      LOG_LEVEL: 'debug',
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
      CRYPTO_ESCROW_KEY_FILE: '',
    },
    { write: (line) => lines.push(line) },
    database,
    [],
    override,
  );

  const grant = async (userId: string, roles: readonly string[]): Promise<void> => {
    await run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, role from memberships, unnest($2::text[]) role where user_id = $1`,
      [userId, roles],
    );
  };

  const browserOf = async (made: Person): Promise<Company> => {
    const browser = new Browser(app);
    await browser.signIn(made.subject);
    return new Company(browser, made);
  };

  const makeHost = async (organisationId: string): Promise<void> => {
    const trigger = 'trigger organisations_tenant_owned_stays';
    await run(`alter table organisations disable ${trigger}`);
    await run(`update organisations set tenant_owned = false where tenant_owned`);
    await run(`update organisations set tenant_owned = true where id = $1`, [organisationId]);
    await run(`alter table organisations enable ${trigger}`);
  };

  /** A signed-in member of a new company of this party type with these company roles. */
  const signedIn = async (
    roles: readonly string[],
    { host = false, partyType = 'main_contractor' } = {},
  ): Promise<Company> => {
    const made = await people.seat(projectId);
    await run(`update organisations set party_types = array[$2] where id = $1`, [
      made.organisationId,
      partyType,
    ]);
    await run(`update participants set party_type = $2 where id = $1`, [
      made.participantId,
      partyType,
    ]);
    if (host) await makeHost(made.organisationId);
    await grant(made.userId, roles);
    return browserOf(made);
  };

  const typeId = (code: string) =>
    scalar(`select id as value from document_type where code = $1`, [code]);
  const roleId = () => scalar(`select id as value from staff_role where code = 'site_engineer'`);

  return {
    tenantId,
    projectId,
    lines,
    /** The application's own login, for statements row security has to judge. */
    database,
    fixture,
    run,
    scalar,
    people,
    signedIn,
    /** Another signed-in person of the same company, with this role on its project seat. */
    async colleagueIn(company: Company, projectRole: string): Promise<Company> {
      return browserOf(await people.colleague(projectId, company.who, projectRole));
    },
    browserOf,
    typeId,
    roleId,

    async newPerson(company: Company, extra: object = {}): Promise<Body> {
      const reply = await company.post('people', {
        fullName: NAME,
        staffRoleId: await roleId(),
        emirateProfile: 'dubai',
        residencyRegime: 'expatriate',
        ...extra,
      });
      expect(reply.status, reply.text).toBe(201);
      return reply.body;
    },

    async submitted(company: Company, base: string, values: object): Promise<string> {
      const created = await company.post(base, values);
      expect(created.status, created.text).toBe(201);
      const done = await company.command(`${base}/${created.body.id}/submit`, 1);
      expect(done.status, done.text).toBe(200);
      return created.body.id;
    },

    /** A record-only subcontractor on the project. */
    async recordOnlySubcontractor(): Promise<string> {
      const id = await people.organisation('Sub');
      await run(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
         values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active')`,
        [tenantId, projectId, id],
      );
      return id;
    },

    async stop(): Promise<void> {
      await closeAuthApps();
      await fixture.stop();
    },
  };
}

export type CompanyPapers = Awaited<ReturnType<typeof startCompanyPapers>>;
