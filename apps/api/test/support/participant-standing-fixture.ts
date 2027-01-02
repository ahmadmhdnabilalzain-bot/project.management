import { randomUUID } from 'node:crypto';
import type { Participation } from '@pm/contracts';
import type pg from 'pg';
import type { Type } from '@nestjs/common';
import { expect } from 'vitest';
import { fillInstallationLists } from '../../src/installation-setup/installation-lists.js';
import { inviteFirstAdministrator } from '../../src/modules/tenancy/provisioning/first-administrator.js';
import { UserService } from '../../src/modules/tenancy/services/user.service.js';
import { createVerifiedSignIn } from '../../src/platform/auth/verified-sign-in.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { deliverCompanyNotices } from './company-notices.js';
import {
  type EmptyInstallation,
  type EmptyInstallations,
  startEmptyInstallations,
} from './empty-installation.js';
import { createFakeLogger } from './tenancy-fakes.js';
import { createUserService } from './user-linking.js';

/**
 * An installation with a consultancy as its host, two client companies and a builder, for the
 * tests of suspending and reinstating. Because the host is a consultancy, the client is an
 * appointed company and can be the last one on a project.
 */
let installations: EmptyInstallations;
let app: StartedAuthApp;
export let installation: EmptyInstallation;
export let admin: pg.Pool;

export interface Signed {
  readonly browser: Browser;
  readonly userId: string;
}

export interface Company {
  readonly id: string;
  readonly administrator: Signed;
}

export interface Appointed extends Company {
  readonly participantId: string;
}

export let host: Signed;
export let hostCompany: string;
export let client: Company;
export let secondClient: Company;
export let builder: Company;

/** A provider of the running application, for what no route offers. */
export const provider = <T>(token: Type<T>): T => app.app.get(token);

export const rows = async (
  text: string,
  values: unknown[] = [],
): Promise<Record<string, unknown>[]> =>
  (await admin.query<Record<string, unknown>>(text, values)).rows;

export const headers = () => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${randomUUID()}"`,
});
export const get = (who: Signed, path: string) => who.browser.request('GET', `/api/v1${path}`);
export const post = (who: Signed, path: string, body: object = {}) =>
  who.browser.request('POST', `/api/v1${path}`, headers(), undefined, body);

export async function made<T>(who: Signed, path: string, body: object = {}): Promise<T> {
  const response = await post(who, path, body);
  expect(response.statusCode, `${path} ${response.body}`).toBe(201);
  return response.json<T>();
}

export const address = () => `p${randomUUID().slice(0, 8)}@example.test`;

export async function signIn(token: string, email: string): Promise<Signed> {
  const subject = randomUUID();
  const user = await app.app
    .get(UserService)
    .acceptInvitation(
      createVerifiedSignIn({ issuer: ISSUER, subject, verifiedAddress: email }),
      token,
    );
  const browser = new Browser(app);
  await browser.signIn(subject);
  return { browser, userId: user.id };
}

export async function invited(by: Signed, companyId: string, role?: string): Promise<Signed> {
  const email = address();
  const issued = await made<{ link: string }>(by, `/companies/${companyId}/invitations`, {
    displayName: email.split('@')[0],
    email,
    ...(role === undefined ? {} : { companyRole: role }),
  });
  return signIn(issued.link.split('#')[1] ?? '', email);
}

export async function company(name: string, partyType: string): Promise<Company> {
  const { id } = await made<{ id: string }>(host, '/companies', {
    legalNameEn: name,
    partyTypes: [partyType],
  });
  return { id, administrator: await invited(host, id, 'organisation_admin') };
}

export const participantsOf = (projectId: string) => `/project-register/${projectId}/participants`;

export async function appoint(
  projectId: string,
  who: Company,
  partyType: string,
): Promise<Appointed> {
  const appointment = await made<Participation>(host, participantsOf(projectId), {
    organisationId: who.id,
    partyType,
  });
  expect(appointment.status).toBe('active');
  return { ...who, participantId: appointment.participantId };
}

/** A project with the client and the contractor on it, and whoever else is asked for. */
export async function project() {
  const { id } = await made<{ id: string }>(host, '/project-register', {
    name: 'Tower',
    code: `T${randomUUID().slice(0, 6).toUpperCase()}`,
  });
  const owner = await appoint(id, client, 'developer');
  const contractor = await appoint(id, builder, 'main_contractor');
  const listed = (await get(host, participantsOf(id))).json<{ data: Participation[] }>().data;
  const hostParticipant = listed.find((one) => one.isHost)?.participantId ?? '';
  return { id, owner, contractor, hostParticipant };
}

export const suspension = (projectId: string, participantId: string) =>
  `${participantsOf(projectId)}/${participantId}/suspension`;
export const reinstatement = (projectId: string, participantId: string) =>
  `${participantsOf(projectId)}/${participantId}/reinstatement`;

export const listedAs = async (who: Signed, projectId: string, participantId: string) =>
  (await get(who, participantsOf(projectId)))
    .json<{ data: Participation[] }>()
    .data.find((one) => one.participantId === participantId);

export const statusOf = async (participantId: string) =>
  (await rows('select status from participants where id = $1', [participantId]))[0]?.['status'];

export const auditOf = async (participantId: string) =>
  (
    await rows(
      `select action from audit_event
        where record_id = $1 and action in ('participant.suspended', 'participant.reinstated')
        order by seq`,
      [participantId],
    )
  ).map((row) => row['action']);

export const eventsOf = async (participantId: string) =>
  (
    await rows(
      'select event_type from outbox_event where aggregate_id = $1 order by occurred_at, id',
      [participantId],
    )
  ).map((row) => row['event_type']);

/** Who was told about the company's standing, one entry for each notice. */
export const toldTo = async (organisationId: string, typeKey: string) => {
  await deliverCompanyNotices({ admin, database: installation.app }, organisationId);
  return (
    await rows(
      `select n.recipient_user_id from notification n
         join participants p on p.id = n.record_id
        where p.organisation_id = $1 and n.type_key = $2`,
      [organisationId, typeKey],
    )
  ).map((row) => row['recipient_user_id']);
};

export async function openInstallation(): Promise<void> {
  installations = await startEmptyInstallations();
  installation = await installations.create();
  admin = installation.admin;
  const email = address();
  const first = await inviteFirstAdministrator(
    {
      owner: installation.owner,
      users: createUserService(installation.app, createFakeLogger().logger),
    },
    {
      companyName: 'Host Consultants',
      partyType: 'lead_consultant',
      displayName: 'First Admin',
      address: email,
    },
  );
  hostCompany = first.organisationId;
  await fillInstallationLists({
    owner: installation.owner,
    app: installation.app,
    execute: true,
    logger: createFakeLogger().logger,
  });
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: Buffer.alloc(32, 9).toString('base64'),
    },
    undefined,
    installation.app,
  );
  host = await signIn(first.token, email);
  client = await company('Crown Estates', 'developer');
  secondClient = await company('Harbour Estates', 'developer');
  builder = await company('Gulf Build', 'main_contractor');
}

export async function closeInstallation(): Promise<void> {
  await closeAuthApps();
  await installation.close();
  await installations.stop();
}
