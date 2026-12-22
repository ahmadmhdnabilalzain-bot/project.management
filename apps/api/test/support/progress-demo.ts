import type pg from 'pg';
import { DEMO_PACKAGES, seedDemoProgress } from '../../src/modules/progress/demo-seed.js';
import { ProgressRepository } from '../../src/modules/progress/progress.repository.js';
import { siteDate } from '../../src/modules/progress/progress-rules.js';
import { Database } from '../../src/platform/database/database.js';
import { startProgressApp } from './progress-app.js';
import {
  insertNode,
  LOCATION,
  ORG,
  PEOPLE,
  PROJECT,
  seedProgressParties,
  TENANT,
} from './progress-scenario.js';

/** The demo tower behind the real application: the nine packages with the demo progress. */
export const ROOT = 'e0000000-0000-4000-8000-000000000000';

export const packageNode = (key: string): string => {
  const index = DEMO_PACKAGES.findIndex((item) => item.key === key) + 1;
  if (index === 0) throw new Error(`Unknown demo package: ${key}`);
  return `e0000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
};

export const TODAY = siteDate(new Date());

const COMPANY: Readonly<Record<string, string>> = {
  'gc-ironbark': ORG.main,
  'mep-palmcool': ORG.second,
  'dom-meadowlark-ceilings': ORG.recordOnly,
  'nsc-sentinel-vision': ORG.recordOnly,
};

async function seedDemoTree(admin: pg.Pool): Promise<void> {
  await seedProgressParties(admin);
  await insertNode(admin, { id: ROOT, parentId: null, type: 'project', code: 'ROOT' });
  for (const [sortOrder, item] of DEMO_PACKAGES.entries()) {
    await insertNode(admin, {
      id: packageNode(item.key),
      parentId: ROOT,
      type: 'package',
      code: item.key.toUpperCase(),
      sortOrder,
    });
  }
}

export async function startProgressDemo() {
  const harness = await startProgressApp(seedDemoTree);
  // The demo seed writes as provisioning does, never as the runtime role.
  const provisioning = new Database(harness.postgres.adminPool, 10_000, {
    requireRestrictedRole: false,
  });
  const seedAgain = () =>
    provisioning.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
      seedDemoProgress(tx, new ProgressRepository(), {
        tenantId: TENANT,
        projectId: PROJECT,
        today: TODAY,
        rootNodeId: ROOT,
        locationNodeId: LOCATION,
        nodeIdOf: packageNode,
        organisationIdOf: (key) => COMPANY[key] ?? '',
        contractor: { userId: PEOPLE.engineer.userId, orgId: ORG.main },
        consultant: { userId: PEOPLE.resident.userId, orgId: ORG.consultant },
      }),
    );
  await seedAgain();
  return Object.assign(harness, { seedAgain });
}

export type DemoHarness = Awaited<ReturnType<typeof startProgressDemo>>;
