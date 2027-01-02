/**
 * `node dist/demo-host/seed-records.js`, in the API's container of the hosted demo: the calendar,
 * contracts, completion date, payment claims, responsibility matrix, bill of quantities, contract terms and subcontract records of the demo, written by the modules' own seeds. Not the site
 * roster: its trades are an installation list that nothing fills yet.
 * The companies, project and work packages are those of `infra/render/demo/seed.sql`, which runs
 * first. A second run adds nothing.
 *
 * It refuses any installation but that one: the profile must be `demo` or `local`, and the demo
 * tenant of that file must be there under its name.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { Principal } from '@pm/policy';
import { and, eq, max } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { seedDemoBoq } from '../modules/boq/demo-seed.js';
import { loadConfig } from '../config/index.js';
import {
  ContractDates,
  type ContractCaller,
  ContractRecords,
  ContractRegisterService,
  primaryMainContract,
  seedDemoContracts,
} from '../modules/contracts/index.js';
import { seedDemoPaymentClaims } from '../modules/payment-claims/index.js';
import { seedDemoCommercialTerms } from '../modules/commercial-terms/index.js';
import { seedDemoSubcontracts } from '../modules/subcontracts/index.js';
import { seedDemoResponsibility } from '../modules/platform/responsibility/index.js';
import { AuditWriter } from '../platform/audit/audit-writer.js';
import {
  CalendarService,
  DEMO_CALENDAR_SETTINGS,
  seedTenantCalendar,
} from '../platform/calendar/index.js';
import { Database } from '../platform/database/database.js';
import { Outbox } from '../platform/events/outbox.js';
import { RecordGrantService } from '../platform/grants/record-grant.service.js';
import { MoneyGuard } from '../platform/money-guard/index.js';
import { systemClock } from '../platform/events/clock.js';
import { NumberingService } from '../platform/numbering/index.js';
import {
  contract,
  participants,
  plannedCurveOverride,
  tenants,
} from '../platform/database/schema/index.js';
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
    await seedCompletionDate(database, app.get(ContractDates, { strict: false }), organisationIds);
    const calendars = app.get(CalendarService, { strict: false });
    await seedDemoPaymentClaims(
      {
        database,
        grants: app.get(RecordGrantService, { strict: false }),
        audit: app.get(AuditWriter, { strict: false }),
        outbox: app.get(Outbox, { strict: false }),
        moneyGuard: app.get(MoneyGuard, { strict: false }),
        calendar: (tx) => calendars.forTenant(tx),
      },
      {
        tenantId,
        projectId,
        actorId,
        signers: new Map([[mainContractorOrgId, DEMO_HOST.quantitySurveyorId]]),
        today: new Date(),
      },
    );
    await seedDemoResponsibility(database, {
      tenantId,
      projectId,
      mainContractorOrgId,
      organisationIds,
      packageIds: demoPackages(),
    });
    await seedDemoBoq(
      {
        database,
        grants: app.get(RecordGrantService, { strict: false }),
        audit: app.get(AuditWriter, { strict: false }),
      },
      { tenantId, projectId, actorId, organisationId: mainContractorOrgId },
    );
    await seedDemoCommercialTerms(
      {
        database,
        audit: app.get(AuditWriter, { strict: false }),
        moneyGuard: app.get(MoneyGuard, { strict: false }),
        calendars,
        clock: systemClock,
      },
      { tenantId, projectId, actorId, organisationIds },
    );
    await seedDemoSubcontracts(
      {
        database,
        audit: app.get(AuditWriter, { strict: false }),
        numbering: app.get(NumberingService, { strict: false }),
        clock: systemClock,
      },
      { tenantId, projectId, actorId, organisationIds },
    );
    process.stdout.write(
      'Demo calendar, contracts, dates, claims, responsibilities, bill of quantities, terms and subcontract records are there.\n',
    );
  } finally {
    await app.close();
  }
}

/**
 * The completion date of the main contract, as the employer records it: the handover day, where the
 * planned curve of `seed.sql` ends. No demo person holds the permission to enter it.
 */
async function seedCompletionDate(
  database: Database,
  dates: ContractDates,
  organisationIds: ReadonlyMap<string, string>,
): Promise<void> {
  const { tenantId, projectId } = DEMO_HOST;
  const employerOrgId = organisationIds.get('dev-cedar-plateau') ?? '';
  const [employer] = await database.withTenant(tenantId, (tx) =>
    tx
      .select({ participantId: participants.id, partyClass: participants.partyClass })
      .from(participants)
      .where(
        and(eq(participants.projectId, projectId), eq(participants.organisationId, employerOrgId)),
      ),
  );
  if (employer === undefined) throw new Error('The developer is not on the demo project.');
  const { participantId, partyClass } = employer;
  const scope = { tenantId, projectId, participantId, partyOrgId: employerOrgId };
  await database.withScope(scope, async (tx) => {
    const main = await primaryMainContract(tx);
    if (main === null || (await dates.get(tx, main.id)).currentCompletionDate !== null) return;
    const [curve] = await tx
      .select({ handover: max(plannedCurveOverride.pointDate) })
      .from(plannedCurveOverride)
      .where(eq(plannedCurveOverride.projectId, projectId));
    if (curve?.handover == null) return;
    const [header] = await tx
      .select({ rowVersion: contract.rowVersion })
      .from(contract)
      .where(eq(contract.id, main.id));
    const caller: ContractCaller = {
      principal: {
        userId: DEMO_HOST.actorId,
        tenantId,
        orgId: employerOrgId,
        partyType: partyClass as Principal['partyType'],
        partyTypeId: 'developer',
        suspended: false,
        // The register asks for the employer's right to change the contract.
        assignments: [
          { roleId: 'developer_finance', scope: { level: 'project', projectId } },
        ] satisfies Principal['assignments'],
      },
      projectId,
      participantId,
    };
    await dates.append(
      tx,
      caller,
      main.id,
      {
        kind: 'initial',
        dateAfter: curve.handover,
        reason: 'Date for completion of the contract.',
      },
      () => header?.rowVersion ?? 0,
    );
  });
}

main().catch((error: unknown) => {
  process.stderr.write(`seed-records: ${error instanceof Error ? error.message : String(error)}\n`);
  if (error instanceof Error && error.cause instanceof Error) {
    process.stderr.write(`cause: ${error.cause.message}\n`);
  }
  process.exitCode = 1;
});
