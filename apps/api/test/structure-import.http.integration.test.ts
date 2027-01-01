import { randomUUID } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inviteFirstAdministrator } from '../src/modules/tenancy/provisioning/first-administrator.js';
import { UserService } from '../src/modules/tenancy/services/user.service.js';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import {
  type EmptyInstallation,
  type EmptyInstallations,
  startEmptyInstallations,
} from './support/empty-installation.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createUserService } from './support/user-linking.js';

/** The structure file from the set-up screens: preview, then import, as CSV and as Excel. */
let installations: EmptyInstallations;
let installation: EmptyInstallation;
let app: StartedAuthApp;
let admin: pg.Pool;
let host: Browser;
let contractorAdmin: Browser;
let projectId: string;

const rows = async (text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> =>
  (await admin.query<Record<string, unknown>>(text, values)).rows;

const headers = (key: string = randomUUID()) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${key}"`,
});

async function made<T>(who: Browser, path: string, body: object = {}): Promise<T> {
  const response = await who.request('POST', `/api/v1${path}`, headers(), undefined, body);
  expect(response.statusCode, `${path} ${response.body}`).toBe(201);
  return response.json<T>();
}

async function signIn(token: string, email: string): Promise<Browser> {
  const subject = randomUUID();
  await app.app
    .get(UserService)
    .acceptInvitation(
      createVerifiedSignIn({ issuer: ISSUER, subject, verifiedAddress: email }),
      token,
    );
  const browser = new Browser(app);
  await browser.signIn(subject);
  return browser;
}

beforeAll(async () => {
  installations = await startEmptyInstallations();
  installation = await installations.create();
  admin = installation.admin;
  const email = 'first@example.test';
  const first = await inviteFirstAdministrator(
    {
      owner: installation.owner,
      users: createUserService(installation.app, createFakeLogger().logger),
    },
    {
      companyName: 'Host Developments',
      partyType: 'developer',
      displayName: 'First Admin',
      address: email,
    },
  );
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: Buffer.alloc(32, 9).toString('base64'),
    },
    undefined,
    installation.app,
  );
  host = await signIn(first.token, email);
  projectId = (await made<{ id: string }>(host, '/project-register', { name: 'Tower', code: 'T1' }))
    .id;
  const contractor = (
    await made<{ id: string }>(host, '/companies', {
      legalNameEn: 'Example Contracting',
      partyTypes: ['main_contractor'],
    })
  ).id;
  await made(host, `/project-register/${projectId}/participants`, {
    organisationId: contractor,
    partyType: 'main_contractor',
  });
  const address = 'boss@example.test';
  const issued = await made<{ link: string }>(host, `/companies/${contractor}/invitations`, {
    displayName: 'Boss',
    email: address,
    companyRole: 'organisation_admin',
  });
  contractorAdmin = await signIn(issued.link.split('#')[1] ?? '', address);
});

afterAll(async () => {
  await closeAuthApps();
  await installation.close();
  await installations.stop();
});

const HEADER = 'code,parent_code,name_en,name_ar,node_type,responsible_org';
const CSV = [
  HEADER,
  'B1,,Tower A,البرج أ,building,',
  'L01,B1,Level 1,,floor,',
  'STR,,Structure,,package,Example Contracting',
  'RAFT,STR,Raft,,activity,',
].join('\n');

const file = (text: string | Uint8Array) => ({
  content: Buffer.from(typeof text === 'string' ? Buffer.from(text, 'utf8') : text).toString(
    'base64',
  ),
});

const path = (id = projectId) => `/api/v1/project-register/${id}/structure-imports`;
const preview = (who: Browser, body: object, id = projectId) =>
  who.request('POST', `${path(id)}/preview`, headers(), undefined, body);
const run = (who: Browser, body: object, key?: string) =>
  who.request('POST', path(), headers(key), undefined, body);

const nodes = async () =>
  (
    await rows(`select path from wbs_nodes union all select path from location_nodes order by path`)
  ).map((row) => row['path']);

/** A workbook as Excel writes one: shared strings, and empty cells left out. */
function workbook(table: readonly (readonly string[])[]): Uint8Array {
  const strings: string[] = [];
  const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const sheet = table
    .map((cells, row) => {
      const written = cells
        .map((value, column) => {
          if (value === '') return '';
          strings.push(value);
          const reference = `${String.fromCharCode(65 + column)}${String(row + 1)}`;
          return `<c r="${reference}" t="s"><v>${String(strings.length - 1)}</v></c>`;
        })
        .join('');
      return `<row r="${String(row + 1)}">${written}</row>`;
    })
    .join('');
  return zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      `<sst>${strings.map((one) => `<si><t>${escape(one)}</t></si>`).join('')}</sst>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
  });
}

// The cases build on one another, as imports of one project do.
describe('the structure file from the set-up screens', () => {
  it('previews what it would add, and writes nothing', async () => {
    const answer = await preview(host, file(CSV));

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json()).toMatchObject({ added: 4, companiesSet: 1, faultCount: 0 });
    expect(await nodes()).toEqual([]);
  });

  it('names every fault by row and column, and imports nothing from such a file', async () => {
    const bad = file(
      [HEADER, 'B1,,,,building,', 'X,,X,,package,Nobody Ltd', 'Y,NO,Y,,activity,'].join('\n'),
    );

    const answer = await preview(host, bad);
    const refused = await run(host, bad);

    expect(
      answer
        .json<{ faults: { row: number; column: string; code: string }[] }>()
        .faults.map((one) => [one.row, one.column, one.code]),
    ).toEqual([
      [2, 'name_en', 'NAME_REQUIRED'],
      [3, 'responsible_org', 'UNKNOWN_COMPANY'],
      [4, 'parent_code', 'UNKNOWN_PARENT'],
    ]);
    expect(refused.statusCode, refused.body).toBe(422);
    expect(await nodes()).toEqual([]);
  });

  it('imports once confirmed, in the name of the person, and once for a repeated request', async () => {
    const key = randomUUID();

    const first = await run(host, file(CSV), key);
    const again = await run(host, file(CSV), key);

    expect([first.statusCode, again.statusCode], first.body).toEqual([201, 201]);
    expect(first.json()).toMatchObject({ added: 4, companiesSet: 1 });
    expect(await nodes()).toEqual(['/B1', '/B1/L01', '/T1', '/T1/STR', '/T1/STR/RAFT']);
    expect(
      await rows(`select actor_type from audit_event where action = 'project.structure_imported'`),
    ).toEqual([{ actor_type: 'user' }]);
  });

  it('reads an Excel file, adds and renames, and removes nothing', async () => {
    const sheet = workbook([
      HEADER.split(','),
      ['B1', '', 'Tower Alpha', '', 'building'],
      ['L02', 'B1', 'Level 2', '', 'floor'],
    ]);

    const answer = await run(host, file(sheet));

    expect(answer.statusCode, answer.body).toBe(201);
    expect(answer.json()).toMatchObject({ added: 1, renamed: 1, notInFile: 3 });
    expect(await nodes()).toContain('/B1/L01');
    expect(await nodes()).toContain('/B1/L02');
  });

  it('refuses a file that is neither, without failing', async () => {
    const answer = await preview(host, file(new Uint8Array([0x50, 0x4b, 1, 2, 3])));

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json()).toMatchObject({ faults: [{ code: 'UNREADABLE' }], faultCount: 1 });
  });

  it('is for the host alone: a main contractor neither previews nor imports', async () => {
    const before = await nodes();

    const answers = [
      await preview(contractorAdmin, file(CSV)),
      await run(contractorAdmin, file(`${CSV}\nZ,,Z,,plot,`)),
    ];

    expect(answers.map((answer) => answer.statusCode)).toEqual([403, 403]);
    expect(await nodes()).toEqual(before);
  });

  it("is closed to a consultant's administrator and to an ordinary person of the host", async () => {
    const consultant = (
      await made<{ id: string }>(host, '/companies', {
        legalNameEn: 'Example Consulting',
        partyTypes: ['lead_consultant'],
      })
    ).id;
    await made(host, `/project-register/${projectId}/participants`, {
      organisationId: consultant,
      partyType: 'lead_consultant',
    });
    const companies = await host.request('GET', '/api/v1/companies', headers());
    const own = companies
      .json<{ data: { id: string; isHost: boolean }[] }>()
      .data.find((company) => company.isHost);
    const invite = async (companyId: string, companyRole?: string) => {
      const address = `p${randomUUID().slice(0, 8)}@example.test`;
      const issued = await made<{ link: string }>(host, `/companies/${companyId}/invitations`, {
        displayName: 'Person',
        email: address,
        ...(companyRole === undefined ? {} : { companyRole }),
      });
      return signIn(issued.link.split('#')[1] ?? '', address);
    };
    const others = [
      { who: await invite(consultant, 'organisation_admin'), status: 403 },
      // Somebody with no role anywhere is not told that there is anything here.
      { who: await invite(own?.id ?? ''), status: 404 },
    ];
    const before = await nodes();

    for (const { who, status } of others) {
      // An existing project and an unknown one are answered alike.
      const answers = [
        await preview(who, file(CSV)),
        await preview(who, file(CSV), randomUUID()),
        await run(who, file(`${CSV}\nY,,Y,,plot,`)),
      ];
      expect(answers.map((answer) => answer.statusCode)).toEqual([status, status, status]);
    }
    expect(await nodes()).toEqual(before);
  });

  it('refuses a file over the size of a screen upload', async () => {
    const answer = await preview(host, file('x'.repeat(701 * 1024)));

    expect(answer.statusCode).toBe(400);
  });

  it('answers a project that does not exist with 404', async () => {
    const answer = await preview(host, file(CSV), randomUUID());

    expect(answer.statusCode).toBe(404);
  });
});
