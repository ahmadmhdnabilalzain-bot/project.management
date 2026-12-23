import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { type INestApplicationContext } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { authTestEnvironment } from '../src/config/auth-test-environment.js';
import { loadConfig } from '../src/config/index.js';
import { openDemoApplication } from '../src/installation-setup/demo/demo-application.js';
import { DEMO_COMPANIES, DEMO_HOST_REF } from '../src/installation-setup/demo/demo-companies.js';
import { seedDemoInstallation } from '../src/installation-setup/demo/seed-demo.js';
import { inviteFirstAdministrator } from '../src/modules/tenancy/provisioning/first-administrator.js';
import {
  type EmptyInstallation,
  type EmptyInstallations,
  startEmptyInstallations,
} from './support/empty-installation.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createUserService } from './support/user-linking.js';

/** The demo records, and the two things that keep them out of a client's installation. */
let installations: EmptyInstallations;
const ORIGIN = 'https://app.example.test';

beforeAll(async () => {
  installations = await startEmptyInstallations();
});

afterAll(async () => {
  await installations.stop();
});

const firstAdmin = (installation: EmptyInstallation, demo: boolean) =>
  inviteFirstAdministrator(
    {
      owner: installation.owner,
      users: createUserService(installation.app, createFakeLogger().logger),
    },
    {
      companyName: 'Cedar Plateau Developments LLC',
      partyType: 'developer',
      displayName: 'First Admin',
      address: 'first.admin@example.test',
      demo,
    },
  );

const environment = (installation: EmptyInstallation) => ({
  ...authTestEnvironment,
  SESSION_KEY_PROVIDER: 'local',
  CRYPTO_ESCROW_KEY_FILE: '',
  DATABASE_URL: installation.urls.app,
  DEPLOYMENT_PROFILE: 'local',
  CRYPTO_KEY_PROVIDER: 'development',
  CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
});

const application = (installation: EmptyInstallation): Promise<INestApplicationContext> =>
  openDemoApplication(loadConfig({ ...environment(installation), PUBLIC_ORIGIN: ORIGIN }));

const count = async (installation: EmptyInstallation, table: string): Promise<number> =>
  Number(
    (await installation.admin.query<{ n: string }>(`select count(*) as n from ${table}`)).rows[0]
      ?.n,
  );

describe('the mark of a demo installation', () => {
  it('is set with the first administrator of an empty installation, and repeats', async () => {
    const installation = await installations.create();
    try {
      await firstAdmin(installation, true);
      await firstAdmin(installation, true);

      const { rows } = await installation.admin.query('select demo from installation');
      expect(rows).toEqual([{ demo: true }]);
    } finally {
      await installation.close();
    }
  });

  it('cannot be set once a company exists, by the command or by the owner', async () => {
    const installation = await installations.create();
    try {
      await firstAdmin(installation, false);

      await expect(firstAdmin(installation, true)).rejects.toMatchObject({ code: 'NOT_EMPTY' });
      await expect(
        installation.owner.client.execute('update installation set demo = true'),
      ).rejects.toMatchObject({
        cause: { constraint: 'installation_demo_only_when_empty' },
      });
      const { rows } = await installation.admin.query('select demo from installation');
      expect(rows).toEqual([{ demo: false }]);
    } finally {
      await installation.close();
    }
  });

  it('cannot be set by the application', async () => {
    const installation = await installations.create();
    try {
      await expect(
        installation.app.client.execute('update installation set demo = true'),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
    } finally {
      await installation.close();
    }
  });
});

describe('the demo records', () => {
  it('are refused where the mark is missing, and nothing is written', async () => {
    const installation = await installations.create();
    await firstAdmin(installation, false);
    const app = await application(installation);
    try {
      await expect(
        seedDemoInstallation({ app, owner: installation.owner, logger: createFakeLogger().logger }),
      ).rejects.toMatchObject({ code: 'NOT_A_DEMO' });

      expect(await count(installation, 'projects')).toBe(0);
      expect(await count(installation, 'trade')).toBe(0);
    } finally {
      await app.close();
      await installation.close();
    }
  });

  it('are written into a demo installation, once however often it runs', async () => {
    const installation = await installations.create();
    await firstAdmin(installation, true);
    const app = await application(installation);
    const seed = () =>
      seedDemoInstallation({ app, owner: installation.owner, logger: createFakeLogger().logger });
    const tables = [
      'organisations',
      'projects',
      'participants',
      'users',
      'contract',
      'worker',
      'responsibility_rows',
      'wbs_nodes',
    ];
    const all = async () => {
      const counts: Record<string, number> = {};
      for (const table of tables) counts[table] = await count(installation, table);
      return counts;
    };
    try {
      await seed();
      const first = await all();
      await seed();

      expect(await all()).toEqual(first);
      expect(first['organisations']).toBe(DEMO_COMPANIES.length + 1);
      expect(first['projects']).toBe(1);
      for (const table of tables) expect(first[table], table).toBeGreaterThan(0);
      // No demo record makes a login.
      expect(await count(installation, 'identity')).toBe(0);
    } finally {
      await app.close();
      await installation.close();
    }
  });

  it('name the companies of the seed file', () => {
    const file = parse(
      readFileSync(
        new URL('../../../docs/design/demo-seed/02-parties.yaml', import.meta.url),
        'utf8',
      ),
    ) as { companies: { id: string; name: string; short_code: string; party_type: string }[] };
    const expected = file.companies.filter(
      (one) => one.party_type !== 'authority' && one.id !== DEMO_HOST_REF,
    );

    expect(DEMO_COMPANIES.map((one) => [one.ref, one.name, one.shortCode, one.partyType])).toEqual(
      expected.map((one) => [one.id, one.name, one.short_code, one.party_type]),
    );
  });
});

describe('the seed-demo command', () => {
  it('exits 1 on an installation without the mark, and on a production profile', async () => {
    const installation = await installations.create();
    try {
      await firstAdmin(installation, false);
      const run = async (profile: string) => {
        try {
          await promisify(execFile)(
            process.execPath,
            ['--import', 'tsx', 'src/installation-setup/cli/seed-demo.ts'],
            {
              env: {
                ...process.env,
                ...environment(installation),
                DEPLOYMENT_PROFILE: profile,
                DATABASE_MIGRATION_URL: installation.urls.owner,
                PUBLIC_ORIGIN: ORIGIN,
              },
              timeout: 60_000,
            },
          );
          return 0;
        } catch (error) {
          return (error as { code?: number }).code;
        }
      };

      expect(await run('local')).toBe(1);
      expect(await run('production')).toBe(1);
    } finally {
      await installation.close();
    }
  });
});
