/** Companies with real sign-ins and their own workers, for the tests of the payroll routes. */
import { randomBytes, randomUUID } from 'node:crypto';
import type { Database } from '../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

export interface Member {
  readonly person: Person;
  readonly browser: Browser;
}

export interface Company {
  readonly org: string;
  readonly hr: Member;
  readonly finance: Member;
  readonly workers: { workerId: string }[];
}

export type PayWorld = Awaited<ReturnType<typeof startPayWorld>>;

/** One tenant with a project, the app over a migrated database, and the means to fill it. */
export async function startPayWorld() {
  const tenantId = randomUUID();
  const projectId = randomUUID();
  const fixture: MigratedPostgres = await startMigratedPostgres();
  const database: Database = fixture.createAppDatabase(4);
  const run = <Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => fixture.adminPool.query<Row>(text, values);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [tenantId]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    projectId,
    tenantId,
  ]);
  const people = seatsOn(run, tenantId);
  const app: StartedAuthApp = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
    },
    undefined,
    database,
  );

  const grant = (userId: string, role: string) =>
    run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, $2 from memberships where user_id = $1`,
      [userId, role],
    );

  /** A person of a new company, or a colleague of `of`, holding `roles` in the company, signed in. */
  const member = async (roles: string[], of?: Member, partyType?: string): Promise<Member> => {
    const person =
      of === undefined
        ? await people.seat(projectId, partyType === undefined ? {} : { partyType })
        : await people.colleague(projectId, of.person, 'site_engineer');
    for (const role of roles) await grant(person.userId, role);
    const browser = new Browser(app);
    await browser.signIn(person.subject);
    return { person, browser };
  };

  /** A company with its payroll person, its finance manager and workers it employs. */
  const company = async (names: readonly string[]): Promise<Company> => {
    const hr = await member(['contractor_hr']);
    const org = hr.person.organisationId;
    const finance = await member(['finance_manager'], hr);
    const workers: { workerId: string }[] = [];
    for (const name of names) {
      const { rows } = await run<{ id: string }>(
        `insert into worker (tenant_id, owner_org_id, employer_org_id, full_name)
         values ($1, $2, $2, $3) returning id`,
        [tenantId, org, name],
      );
      workers.push({ workerId: rows[0]?.id ?? '' });
    }
    return { org, hr, finance, workers };
  };

  const send = (
    who: Member,
    method: 'POST' | 'PUT',
    url: string,
    body?: object,
    headers: Record<string, string> = {},
  ) =>
    who.browser.request(
      method,
      url,
      { 'x-pm-csrf': '1', origin: ORIGIN, ...headers },
      undefined,
      body,
    );

  const stop = async () => {
    await closeAuthApps();
    await fixture.stop();
  };

  return { tenantId, projectId, fixture, database, app, run, member, company, send, stop };
}
