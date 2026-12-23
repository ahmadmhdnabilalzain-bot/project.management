/**
 * Writes the demo records into an installation marked as a demo (P-INSTALL). The mark can only be
 * set while an installation is empty, so these records can never reach a client's.
 *
 * Written: the lists, the calendar, the demo companies and project, contracts, the roster and the
 * responsibility matrix. Not written: drawings and submittals, which need real files in storage
 * that no seed makes yet, and progress, whose configuration no login of an installation may write.
 */
import type { INestApplicationContext } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import {
  ContractRecords,
  ContractRegisterService,
  seedDemoContracts,
} from '../../modules/contracts/index.js';
import { seedDemoResponsibility } from '../../modules/platform/responsibility/index.js';
import { DEMO_START_DAY } from '../../modules/progress/demo-seed.js';
import { siteDate } from '../../modules/progress/progress-rules.js';
import { seedDemoRoster } from '../../modules/roster/index.js';
import { DEMO_CALENDAR_SETTINGS, seedTenantCalendar } from '../../platform/calendar/index.js';
import { addDays, civilDate } from '../../platform/calendar/civil-date.js';
import { Database } from '../../platform/database/database.js';
import {
  memberships,
  organisationMemberRoles,
  organisations,
} from '../../platform/database/schema/index.js';
import { fillInstallationLists } from '../installation-lists.js';
import { type DemoWorld, type Installation, makeDemoWorld, required } from './demo-world.js';

export class NotADemoInstallation extends Error {
  readonly code = 'NOT_A_DEMO';

  constructor() {
    super('This installation is not marked a demo, so no demo record is written into it.');
    this.name = 'NotADemoInstallation';
  }
}

export interface SeedDemo {
  /** The application, wired as the API is. */
  readonly app: INestApplicationContext;
  /** Connects as the schema owner. */
  readonly owner: Database;
  readonly logger: Pick<PinoLogger, 'info' | 'warn'>;
}

/** Any id that matches no row: the mark is a setting of the installation, not of a tenant. */
const NO_TENANT_YET = '00000000-0000-0000-0000-000000000000';

export async function seedDemoInstallation({ app, owner, logger }: SeedDemo): Promise<DemoWorld> {
  // Before anything is written.
  await requireDemoMark(owner);
  const database = app.get(Database, { strict: false });
  await fillInstallationLists({ owner, app: database, execute: true, logger });
  const installation = await readInstallation(database);
  const world = await makeDemoWorld(app, installation);
  await seedModules(app, database, world);
  logger.info(
    { tenantId: world.tenantId, projectId: world.projectId },
    'Demo records written; drawings, submittals and progress are not part of this',
  );
  return world;
}

async function requireDemoMark(owner: Database): Promise<void> {
  const found = await owner.withTenant(NO_TENANT_YET, (tx) =>
    tx.execute<{ demo: boolean }>(sql`select demo from installation`),
  );
  if (found.rows[0]?.demo !== true) throw new NotADemoInstallation();
}

async function readInstallation(database: Database): Promise<Installation> {
  const state = await database.withTenant(NO_TENANT_YET, (tx) =>
    tx.execute<{ id: string | null }>(sql`select installation_tenant_id() as id`),
  );
  const tenantId = state.rows[0]?.id;
  if (!tenantId) throw new Error('Run install-first-admin first.');
  const [admin] = await database.withTenant(tenantId, (tx) =>
    tx
      .select({ adminUserId: memberships.userId, hostOrgId: organisations.id })
      .from(organisations)
      .innerJoin(memberships, eq(memberships.organisationId, organisations.id))
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(organisations.tenantOwned, true),
          eq(organisationMemberRoles.roleKey, 'tenant_admin'),
          isNull(memberships.deletedAt),
        ),
      )
      .orderBy(asc(memberships.createdAt))
      .limit(1),
  );
  if (admin === undefined) throw new Error('The installation has no administrator.');
  return { tenantId, ...admin };
}

async function seedModules(
  app: INestApplicationContext,
  database: Database,
  world: DemoWorld,
): Promise<void> {
  const { tenantId, projectId, organisationIds } = world;
  const today = siteDate(new Date());
  const contractor = required(organisationIds, 'gc-ironbark');

  await database.withTenant(tenantId, (tx) =>
    seedTenantCalendar(tx, tenantId, DEMO_CALENDAR_SETTINGS),
  );
  await seedDemoContracts(
    {
      database,
      register: app.get(ContractRegisterService, { strict: false }),
      records: app.get(ContractRecords, { strict: false }),
    },
    { tenantId, projectId, actorId: world.actorId, organisationIds },
  );
  await seedDemoRoster(database, {
    tenantId,
    projectId,
    mainContractorOrgId: contractor,
    organisationIds,
    fromDate: addDays(civilDate(today), DEMO_START_DAY),
  });
  await seedDemoResponsibility(database, {
    tenantId,
    projectId,
    mainContractorOrgId: contractor,
    organisationIds,
    packageIds: world.packageIds,
  });
}
