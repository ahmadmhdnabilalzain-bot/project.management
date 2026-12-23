/**
 * `node dist/demo-host/seed-records.js`, in the API's container of the hosted demo: the calendar,
 * contracts and responsibility matrix of the demo, written by the modules' own seeds. Not the site
 * roster: its trades are an installation list that nothing fills yet.
 * The companies, project and work packages are those of `infra/render/demo/seed.sql`, which runs
 * first. A second run adds nothing.
 *
 * It refuses any installation but that one: the profile must be `demo` or `local`, and the demo
 * tenant of that file must be there under its name.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { loadConfig } from '../config/index.js';
import {
  ContractRecords,
  ContractRegisterService,
  seedDemoContracts,
} from '../modules/contracts/index.js';
import { seedDemoResponsibility } from '../modules/platform/responsibility/index.js';
import { DEMO_CALENDAR_SETTINGS, seedTenantCalendar } from '../platform/calendar/index.js';
import { Database } from '../platform/database/database.js';
import { tenants } from '../platform/database/schema/index.js';
import { registerSensitiveEnvironment } from '../platform/redaction/registered-values.js';
import { DEMO_HOST, demoCompanies, demoPackages } from './demo-ids.js';

async function main(): Promise<void> {
  registerSensitiveEnvironment(process.env);
  if (!['demo', 'local'].includes(process.env['DEPLOYMENT_PROFILE'] ?? '')) {
    throw new Error('Not a demo deployment. Nothing was written.');
  }
  // A job gets every variable of the API's service, and so the one the pre-deploy command
  // migrates with, which the application refuses to hold.
  delete process.env['DATABASE_MIGRATION_URL'];
  const config = loadConfig(process.env);
  // Nothing here signs anyone in, so the session store need not be reachable.
  const app = await NestFactory.createApplicationContext(
    AppModule.register({ ...config, auth: null }),
  );
  try {
    const database = app.get(Database, { strict: false });
    const { tenantId, projectId, actorId } = DEMO_HOST;
    const found = await database.withTenant(tenantId, (tx) =>
      tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId)),
    );
    if (found[0]?.name !== DEMO_HOST.tenantName) {
      throw new Error('This database does not hold the demo tenant. Nothing was written.');
    }
    const organisationIds = demoCompanies();
    const mainContractorOrgId = organisationIds.get('gc-ironbark') ?? '';

    await database.withTenant(tenantId, (tx) =>
      seedTenantCalendar(tx, tenantId, DEMO_CALENDAR_SETTINGS),
    );
    await seedDemoContracts(
      {
        database,
        register: app.get(ContractRegisterService, { strict: false }),
        records: app.get(ContractRecords, { strict: false }),
      },
      { tenantId, projectId, actorId, organisationIds },
    );
    await seedDemoResponsibility(database, {
      tenantId,
      projectId,
      mainContractorOrgId,
      organisationIds,
      packageIds: demoPackages(),
    });
    process.stdout.write('Demo calendar, contracts and responsibilities are there.\n');
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`seed-records: ${error instanceof Error ? error.message : String(error)}\n`);
  if (error instanceof Error && error.cause instanceof Error) {
    process.stderr.write(`cause: ${error.cause.message}\n`);
  }
  process.exitCode = 1;
});
