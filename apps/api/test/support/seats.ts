import { randomUUID } from 'node:crypto';
import { ISSUER } from './auth-session-harness.js';

export interface Person {
  readonly userId: string;
  readonly identityId: string;
  readonly organisationId: string;
  readonly participantId: string;
  readonly subject: string;
}

type Run = (text: string, values: unknown[]) => Promise<unknown>;

/** People of one tenant with a sign-in, a company and a seat, written straight into the tables. */
export function seatsOn(run: Run, tenantId: string) {
  const organisation = async (name: string, partyType = 'main_contractor'): Promise<string> => {
    const id = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, array[$4])`,
      [id, tenantId, name, partyType],
    );
    return id;
  };

  const join = async (userId: string, organisationId: string): Promise<void> => {
    await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
      tenantId,
      userId,
      organisationId,
    ]);
  };

  /** A seat (a project manager's unless named otherwise) for the organisation; returns the participation id. */
  const sit = async (
    userId: string,
    organisationId: string,
    projectId: string,
    { partyType = 'main_contractor', role = 'project_manager' } = {},
  ): Promise<string> => {
    const participantId = randomUUID();
    const memberId = randomUUID();
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, $4, $5, 'active')`,
      [participantId, tenantId, projectId, organisationId, partyType],
    );
    await run(
      `insert into project_members (id, tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4, $5)`,
      [memberId, tenantId, projectId, userId, participantId],
    );
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, $3)`,
      [tenantId, memberId, role],
    );
    return participantId;
  };

  /** A person (a contractor project manager unless named otherwise) seated on the project, linked to a sign-in. */
  const seat = async (
    projectId: string,
    as: { readonly partyType?: string; readonly role?: string } = {},
  ): Promise<Person> => {
    const identityId = randomUUID();
    const userId = randomUUID();
    const subject = randomUUID();
    await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
      identityId,
      ISSUER,
      subject,
    ]);
    await run(
      `insert into users (id, tenant_id, identity_id, display_name, locale) values ($1, $2, $3, 'Person', 'ar')`,
      [userId, tenantId, identityId],
    );
    await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
      identityId,
      tenantId,
    ]);
    const organisationId = await organisation('Org', as.partyType);
    await join(userId, organisationId);
    const participantId = await sit(userId, organisationId, projectId, as);
    return { userId, identityId, organisationId, participantId, subject };
  };

  /** The same person and company, seated on a second project. */
  const alsoSeat = async (person: Person, projectId: string): Promise<void> => {
    await sit(person.userId, person.organisationId, projectId);
  };

  /** A second company the person belongs to, with a seat on the project. */
  const secondCompany = async (person: Person, projectId: string): Promise<string> => {
    const organisationId = await organisation('Second');
    await join(person.userId, organisationId);
    await sit(person.userId, organisationId, projectId);
    return organisationId;
  };

  /** Another project manager of the same company, on the same seat of the project. */
  const colleague = async (
    projectId: string,
    of: Person,
    roleKey = 'project_manager',
  ): Promise<Person> => {
    const identityId = randomUUID();
    const userId = randomUUID();
    const subject = randomUUID();
    const memberId = randomUUID();
    await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
      identityId,
      ISSUER,
      subject,
    ]);
    await run(
      `insert into users (id, tenant_id, identity_id, display_name, locale) values ($1, $2, $3, 'Colleague', 'en')`,
      [userId, tenantId, identityId],
    );
    await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
      identityId,
      tenantId,
    ]);
    await join(userId, of.organisationId);
    await run(
      `insert into project_members (id, tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4, $5)`,
      [memberId, tenantId, projectId, userId, of.participantId],
    );
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, $3)`,
      [tenantId, memberId, roleKey],
    );
    return { ...of, userId, identityId, subject };
  };

  /** A person of a company that holds no seat on any project: how an invited bidder signs in. */
  const guest = async (organisationId: string): Promise<Pick<Person, 'userId' | 'subject'>> => {
    const identityId = randomUUID();
    const userId = randomUUID();
    const subject = randomUUID();
    await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
      identityId,
      ISSUER,
      subject,
    ]);
    await run(
      `insert into users (id, tenant_id, identity_id, display_name, locale) values ($1, $2, $3, 'Estimator', 'en')`,
      [userId, tenantId, identityId],
    );
    await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
      identityId,
      tenantId,
    ]);
    await join(userId, organisationId);
    return { userId, subject };
  };

  return { organisation, seat, colleague, alsoSeat, secondCompany, guest };
}
