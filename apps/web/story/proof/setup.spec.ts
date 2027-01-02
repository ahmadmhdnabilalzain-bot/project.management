import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test, type Browser } from '@playwright/test';

import client from './client.json' with { type: 'json' };
import { accept, operator, type Person } from './installation';

// A new installation to a project at construction with every party seated, the way a client does
// it: invitations, appointments and roles through the product, the project's structure through the
// operator's import (docs/testing/proof-of-main.md). The stories run on what this leaves.

const STORY_ENV = fileURLToPath(new URL('../../../../.proof/story.env', import.meta.url));
const STRUCTURE = fileURLToPath(new URL('./structure.csv', import.meta.url));

interface Identified {
  readonly id: string;
}
interface Participant {
  readonly participantId: string;
  readonly organisationId: string;
  readonly status: string;
}
interface Member {
  readonly userId: string;
  readonly projectMemberId: string;
}

const address = (id: string) => `${id}@example.com`;

class Installation {
  private readonly people = new Map<string, Person>();
  private readonly companies = new Map<string, string>();
  private readonly participants = new Map<string, string>();
  private project = '';

  constructor(
    private readonly browser: Browser,
    administrator: Person,
  ) {
    this.people.set('administrator', administrator);
  }

  private person(id: string): Person {
    const found = this.people.get(id);
    if (!found) throw new Error(`${id} has not signed in yet`);
    return found;
  }

  private company(key: string): string {
    const found = this.companies.get(key);
    if (!found) throw new Error(`no company ${key}`);
    return found;
  }

  private register(path: string): string {
    return `/v1/project-register/${this.project}${path}`;
  }

  async createProjectAndCompanies() {
    const admin = this.person('administrator');
    const companies = await admin.must<{ data: (Identified & { isHost: boolean })[] }>(
      'GET',
      '/v1/companies',
    );
    const host = companies.data.find((company) => company.isHost);
    if (!host) throw new Error('the installation has no host company');
    this.companies.set('client', host.id);
    const project = await admin.must<Identified>('POST', '/v1/project-register', client.project);
    this.project = project.id;
    for (const company of client.companies) {
      const created = await admin.must<Identified>('POST', '/v1/companies', {
        legalNameEn: company.nameEn,
        legalNameAr: company.nameAr,
        partyTypes: [company.partyType],
      });
      this.companies.set(company.key, created.id);
      await admin.must('POST', this.register('/participants'), {
        organisationId: created.id,
        partyType: company.partyType,
        ...('specialism' in company ? { specialism: company.specialism } : {}),
      });
    }
  }

  async invite(invited: (typeof client.people)[number]) {
    const inviter = this.person(invited.invitedBy);
    const { link } = await inviter.must<{ link: string }>(
      'POST',
      `/v1/companies/${this.company(invited.company)}/invitations`,
      {
        displayName: invited.name,
        email: address(invited.id),
        ...('administers' in invited ? { companyRole: 'organisation_admin' } : {}),
      },
    );
    this.people.set(invited.id, await accept(this.browser, address(invited.id), link));
  }

  /** An appointed company takes part once it has an administrator and is activated. */
  async activateCompanies() {
    const admin = this.person('administrator');
    const read = () => admin.must<{ data: Participant[] }>('GET', this.register('/participants'));
    for (const participant of (await read()).data.filter((row) => row.status === 'invited')) {
      // The record-only company has no administrator and stays invited: the answer says why.
      await admin.call(
        'POST',
        this.register(`/participants/${participant.participantId}/activation`),
      );
    }
    for (const participant of (await read()).data) {
      for (const [key, id] of this.companies) {
        if (id === participant.organisationId) {
          this.participants.set(key, participant.participantId);
        }
      }
    }
  }

  importStructure() {
    operator('import-structure', client.project.code, STRUCTURE);
  }

  /** Whoever invited a person gives them their role: nobody gives themselves one. */
  async seat(invited: (typeof client.people)[number]) {
    if (!('role' in invited)) return;
    const me = await this.person(invited.id).must<{ user: { userId: string } }>(
      'GET',
      '/auth/session',
    );
    await this.person(invited.invitedBy).must(
      'POST',
      this.register(`/participants/${this.participants.get(invited.company) ?? ''}/members`),
      {
        userId: me.user.userId,
        roles: [
          {
            roleKey: invited.role,
            ...('everywhere' in invited
              ? { abacConditions: { disciplines: 'all', locations: 'all' } }
              : {}),
          },
        ],
      },
    );
  }

  /** The client's representative takes the role that may move the stage, and opens construction. */
  async openConstruction() {
    const admin = this.person('administrator');
    const representative = this.person('karim.zayed');
    const me = await representative.must<{ user: { userId: string } }>('GET', '/auth/session');
    const members = await admin.must<{ data: Member[] }>(
      'GET',
      this.register(`/participants/${this.participants.get('client') ?? ''}/members`),
    );
    const member = members.data.find((row) => row.userId === me.user.userId);
    if (!member) throw new Error('the representative is not on the project');
    await admin.must('POST', this.register(`/members/${member.projectMemberId}/roles`), {
      roleKey: 'tender_employer_representative',
    });
    await representative.must('POST', `/v1/projects/${this.project}/stage/open`, {
      stage: 'construction',
      reason: 'The works have been on site since before the system.',
      evidence: { kind: 'contract', id: crypto.randomUUID() },
    });
  }

  /** What `scripts/proof/run.py test` tells the stories. */
  hand(over: string) {
    const signIn = (id: string) => address(id);
    const lines = [
      `STORY_PROJECT_ID=${this.project}`,
      `STORY_CONTROLLER=${signIn(client.story.controller)}`,
      `STORY_MANAGER=${signIn(client.story.manager)}`,
      `STORY_ENGINEER=${signIn(client.story.engineer)}`,
    ];
    writeFileSync(over, `${lines.join('\n')}\n`);
  }

  async leave() {
    for (const person of this.people.values()) await person.leave();
  }
}

test('a client sets up its installation and seats every party', async ({ browser }) => {
  const link = process.env['PROOF_ADMIN_LINK'];
  expect(link, 'run this through scripts/proof/run.py seed').toBeTruthy();
  const administrator = await accept(browser, client.administrator.signIn, link ?? '');
  const installation = new Installation(browser, administrator);

  await installation.createProjectAndCompanies();
  const [administrators, others] = [
    client.people.filter((person) => person.invitedBy === 'administrator'),
    client.people.filter((person) => person.invitedBy !== 'administrator'),
  ];
  for (const person of administrators) await installation.invite(person);
  await installation.activateCompanies();
  for (const person of others) await installation.invite(person);
  installation.importStructure();
  for (const person of client.people) await installation.seat(person);
  await installation.openConstruction();

  installation.hand(STORY_ENV);
  await installation.leave();
});
