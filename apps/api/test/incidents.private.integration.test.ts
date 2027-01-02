/**
 * Who was hurt and how (M08-3a, design 04-hse-incidents §3.4): only the company that holds the
 * record writes it, only a holder with the right reads it, every read is audited, and nothing of
 * it reaches the database, the audit log or an answer in the clear.
 */
import { incidentDetailSchema } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RequestScope } from '../src/platform/database/scope-transaction.js';
import {
  adviser,
  appDatabase,
  colleague,
  company,
  developer,
  get,
  holder,
  newPlace,
  PROJECT,
  refused,
  run,
  send,
  TENANT,
  usePermitWorld,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

usePermitWorld();

let employer: Person;
let employerManager: Person;
let bystander: Person;
beforeAll(async () => {
  employer = await company('enabling_contractor', 'hse_officer');
  employerManager = await colleague(employer, 'hse_manager');
  bystander = await company('enabling_contractor', 'hse_officer');
});

const PERSON = { fullName: 'Synthetic Person Qzx', nationality: 'Nowhere' };
const MEDICAL = { injuryNature: 'Synthetic laceration Wvk', treatmentLevel: 'first_aid' };

/** A new incident with one injured person of `employerOrgId`, and the address of that case. */
async function injured(employerOrgId = employer.organisationId): Promise<string> {
  const response = await send(holder, 'POST', '/incidents', {
    reportedKind: 'injury',
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    locationNodeId: await newPlace(),
    summary: 'A worker was hurt on the slab.',
    sharedSummary: 'Work on the slab was interrupted.',
    summaryLanguage: 'en',
    workStopped: false,
    injured: [{ employerOrgId }],
  });
  expect(response.statusCode, response.body).toBe(201);
  const detail = incidentDetailSchema.parse(response.json());
  return `/incidents/${detail.id}/cases/${detail.cases[0]?.id ?? ''}`;
}

const put = (by: Person, url: string, body: object) => send(by, 'PUT', url, body);
const recorded = async (by: Person, url: string, body: object) => {
  const response = await put(by, url, body);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<object>();
};

describe('the injured person', () => {
  it('is recorded by the employer, answered with the case alone, and read back', async () => {
    const at = await injured();
    const answer = await recorded(employer, `${at}/person`, PERSON);
    expect(answer).toEqual({ caseId: at.split('/').at(-1) });
    const read = await get(employer, `${at}/person`);
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json()).toEqual(PERSON);
    // No browser or proxy keeps a copy.
    expect(read.headers['cache-control']).toBe('no-store');
  });

  it('is hidden from every other company, whatever it sees of the incident', async () => {
    const at = await injured();
    await recorded(employer, `${at}/person`, PERSON);
    for (const [who, person] of Object.entries({ holder, adviser, developer, bystander })) {
      const response = await get(person, `${at}/person`);
      expect([403, 404], `${who}: ${response.body}`).toContain(response.statusCode);
      expect(response.body).not.toContain('Qzx');
    }
  });

  it('is recorded by nobody but the employer', async () => {
    const at = await injured();
    for (const person of [holder, bystander]) {
      await refused(put(person, `${at}/person`, PERSON), 404, 'NOT_FOUND');
    }
  });

  it('is recorded once', async () => {
    const at = await injured();
    await recorded(employer, `${at}/person`, PERSON);
    await refused(put(employer, `${at}/person`, PERSON), 409, 'INCIDENT_PRIVATE_ALREADY_RECORDED');
  });

  it('answers not found before anything was recorded, and for a case of another incident', async () => {
    const [at, other] = [await injured(), await injured()];
    await refused(get(employer, `${at}/person`), 404, 'NOT_FOUND');
    const crossed = `${at.split('/cases/')[0] ?? ''}/cases/${other.split('/').at(-1) ?? ''}`;
    await refused(put(employer, `${crossed}/person`, PERSON), 404, 'NOT_FOUND');
  });

  it('takes no new record once the incident is past classification', async () => {
    const at = await injured();
    await run(`update incidents set status = 'investigating' where id = $1`, [at.split('/')[2]]);
    await refused(put(employer, `${at}/person`, PERSON), 409, 'INCIDENT_TAKES_NO_RECORD');
  });

  it('is held by the main contractor for an employer without a login', async () => {
    const orgId = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, $3, array['domestic_subcontractor'])`,
      [orgId, TENANT, `Record only ${orgId}`],
    );
    await run(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active')`,
      [TENANT, PROJECT, orgId],
    );
    const at = await injured(orgId);
    await refused(put(employer, `${at}/person`, PERSON), 404, 'NOT_FOUND');
    await recorded(holder, `${at}/person`, PERSON);
    expect((await get(holder, `${at}/person`)).json()).toEqual(PERSON);
  });
});

describe('a user of the holding company limited to another place', () => {
  const limitedTo = async (userId: string, role: string, locationNodeId: string) => {
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, $2, $3 from project_members where user_id = $1`,
      [userId, role, { disciplines: 'all', locations: [locationNodeId] }],
    );
  };

  it('is refused at the record on the medical routes, though the right is held elsewhere', async () => {
    const at = await injured();
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    // Sees every incident of the company as an officer; manages health and safety elsewhere only.
    const limited = await colleague(employer, 'hse_officer');
    await limitedTo(limited.userId, 'hse_manager', await newPlace());

    await refused(get(limited, `${at}/medical`), 403, 'FORBIDDEN');
    await refused(put(limited, `${at}/medical`, MEDICAL), 403, 'FORBIDDEN');
    // An officer holds the person rights wherever they see an incident.
    expect((await get(limited, `${at}/person`)).statusCode).toBe(404);
  });

  it('does not find the incident on any of the four routes without a right to read it there', async () => {
    const at = await injured();
    const elsewhere = await colleague(employer, 'hse_manager');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [elsewhere.userId, { disciplines: 'all', locations: [await newPlace()] }],
    );
    for (const [path, body] of [
      ['person', PERSON],
      ['medical', MEDICAL],
    ] as const) {
      await refused(get(elsewhere, `${at}/${path}`), 404, 'NOT_FOUND');
      await refused(put(elsewhere, `${at}/${path}`, body), 404, 'NOT_FOUND');
    }
  });
});

describe('the medical record', () => {
  it('is written and read by the employer’s HSE manager', async () => {
    const at = await injured();
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    const read = await get(employerManager, `${at}/medical`);
    expect(read.json()).toEqual(MEDICAL);
    expect(read.headers['cache-control']).toBe('no-store');
  });

  it('is closed to the officer who may see who was hurt', async () => {
    const at = await injured();
    await refused(put(employer, `${at}/medical`, MEDICAL), 403, 'FORBIDDEN');
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    await refused(get(employer, `${at}/medical`), 403, 'FORBIDDEN');
  });

  it('is closed to every other company', async () => {
    const at = await injured();
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    for (const [who, person] of Object.entries({ holder, adviser, developer, bystander })) {
      const response = await get(person, `${at}/medical`);
      expect([403, 404], `${who}: ${response.body}`).toContain(response.statusCode);
    }
  });
});

describe('what is stored', () => {
  it('holds no value in the clear, and audits each write and read by identifier', async () => {
    const at = await injured();
    const [, , incidentId, , caseId] = at.split('/');
    await recorded(employer, `${at}/person`, PERSON);
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    await get(employer, `${at}/person`);
    await get(employerManager, `${at}/medical`);

    const { rows: stored } = await run(
      `select encode(full_name_enc || coalesce(nationality_enc, ''), 'escape') as sealed
         from incident_persons where case_id = $1
       union all
       select encode(injury_nature_enc || treatment_level_enc, 'escape')
         from incident_medical where case_id = $1`,
      [caseId],
    );
    expect(stored).toHaveLength(2);
    const { rows: audit } = await run(
      `select action, to_jsonb(a)::text as entry from audit_event a where record_id = $1 order by action`,
      [incidentId],
    );
    expect(audit.map((row: { action: string }) => row.action)).toEqual([
      'incident.medical_read',
      'incident.medical_recorded',
      'incident.person_read',
      'incident.person_recorded',
      'incident.reported',
    ]);
    const everything = JSON.stringify([stored, audit]);
    for (const value of ['Qzx', 'Wvk', 'Nowhere', 'first_aid']) {
      expect(everything).not.toContain(value);
    }
  });
});

describe('in the database, under the application’s login', () => {
  /** The employer’s scope, with one thing changed at a time. */
  const scope = (changes: Partial<RequestScope> = {}): RequestScope => ({
    tenantId: TENANT,
    projectId: PROJECT,
    partyOrgId: employer.organisationId,
    participantId: employer.participantId,
    principalKeys: [`participant:${employer.participantId}`, `user:${employer.userId}`],
    ...changes,
  });
  const withoutParticipant = (): RequestScope => {
    const { participantId: _, ...rest } = scope();
    return rest;
  };
  const TABLES = ['incident_persons', 'incident_medical', 'incident_private_access'] as const;
  const rows = (as: RequestScope, caseId: string, table: (typeof TABLES)[number]) =>
    appDatabase().withScope(as, async (tx) => {
      const found = await tx.execute(
        sql`select 1 from ${sql.identifier(table)} where case_id = ${caseId}::uuid`,
      );
      return found.rows.length;
    });
  /** Rows of each of the three tables, in the order above. */
  const seen = (as: RequestScope, caseId: string) =>
    Promise.all(TABLES.map((table) => rows(as, caseId, table)));
  /** A case with both private records, so each table has something to hide. */
  const recordedCase = async () => {
    const at = await injured();
    await recorded(employer, `${at}/person`, PERSON);
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    return at;
  };
  const call = (as: RequestScope, caseId: string) =>
    appDatabase().withScope(as, (tx) =>
      tx.execute(
        sql`select hse_record_incident_person(${caseId}::uuid, 'person',
              ${JSON.stringify({ id: randomUUID(), fullName: 'eA==' })}::jsonb)`,
      ),
    );
  const sqlState = async (work: Promise<unknown>) =>
    work.then(
      () => 'done',
      (error: unknown) => (error as { cause?: { code?: string } }).cause?.code,
    );

  const caseOf = (at: string) => at.split('/').at(-1) ?? '';

  it('gives the rows to the holder’s named key and to nobody else', async () => {
    const id = caseOf(await recordedCase());
    expect(await seen(scope(), id)).toEqual([1, 1, 2]);
    expect(await seen(scope({ principalKeys: [] }), id)).toEqual([0, 0, 0]);
    // Another company that forges the employer’s key still reads nothing.
    expect(await seen(scope({ partyOrgId: holder.organisationId }), id)).toEqual([0, 0, 0]);
    expect(await seen(scope({ projectId: randomUUID() }), id)).toEqual([0, 0, 0]);
  });

  it('keeps another company out even if an access row names it', async () => {
    const id = caseOf(await recordedCase());
    // No code writes such a row: the owner policy is the layer behind the function.
    for (const kind of ['identity', 'medical']) {
      await run(
        `insert into incident_private_access (tenant_id, project_id, incident_id, case_id,
           owner_org_id, scope, principal_key, granted_by)
         select tenant_id, project_id, incident_id, case_id, $2, $3, $4, $5
           from incident_persons where case_id = $1`,
        [id, bystander.organisationId, kind, `user:${bystander.userId}`, bystander.userId],
      );
    }
    const theirs = scope({
      partyOrgId: bystander.organisationId,
      participantId: bystander.participantId,
      principalKeys: [`user:${bystander.userId}`],
    });
    expect(await seen(theirs, id)).toEqual([0, 0, 2]);
  });

  it('refuses every write that does not come from the function', async () => {
    const at = await injured();
    const insert = appDatabase().withScope(scope(), (tx) =>
      tx.execute(
        sql`insert into incident_private_access (tenant_id, project_id, incident_id, case_id,
              owner_org_id, scope, principal_key, granted_by)
            values (${TENANT}, ${PROJECT}, ${at.split('/')[2]}::uuid, ${caseOf(at)}::uuid,
              ${employer.organisationId}, 'identity', ${`user:${employer.userId}`},
              ${employer.userId})`,
      ),
    );
    expect(await sqlState(insert)).toBe('42501');
  });

  it('runs the function with a pinned search path, for the application alone', async () => {
    const { rows: found } = await run(
      `select proconfig, has_function_privilege('public', oid, 'execute') as anyone
         from pg_proc where proname = 'hse_record_incident_person'`,
    );
    expect(found).toEqual([{ proconfig: ['search_path=pg_catalog, pg_temp'], anyone: false }]);
  });

  it('lets the function write for the holder alone, reading the holder from the rows', async () => {
    const at = await injured();
    const asAnother = scope({
      partyOrgId: holder.organisationId,
      participantId: holder.participantId,
      principalKeys: [`participant:${holder.participantId}`, `user:${holder.userId}`],
    });
    expect(await sqlState(call(asAnother, caseOf(at)))).toBe('PH404');
    expect(await sqlState(call(scope({ participantId: holder.participantId }), caseOf(at)))).toBe(
      'PH404',
    );
    // Each check alone: the company, then the caller’s own participant key.
    expect(await sqlState(call(scope({ partyOrgId: holder.organisationId }), caseOf(at)))).toBe(
      'PH404',
    );
    expect(
      await sqlState(call(scope({ principalKeys: [`user:${employer.userId}`] }), caseOf(at))),
    ).toBe('PH404');
    expect(await sqlState(call(scope({ principalKeys: [] }), caseOf(at)))).toBe('PH404');
    expect(await sqlState(call(withoutParticipant(), caseOf(at)))).toBe('PH403');
    expect(await sqlState(call(scope(), randomUUID()))).toBe('PH404');
    expect(await sqlState(call(scope(), caseOf(at)))).toBe('done');
  });
});
