/**
 * `node dist/modules/tenancy/cli/install-first-admin.js` (in the repository:
 * `pnpm --filter @pm/api install:first-admin`). Makes the first administrator of an empty
 * installation and prints their invitation link. Steps: docs/runbooks/first-administrator.md.
 *
 * Exit code 0: the link is on standard output. 1: the database refused and nothing changed.
 * 2: bad arguments, bad configuration or a failure; run it again.
 */
import { PinoLogger } from 'nestjs-pino';
import { ConfigValidationError, loadConfig } from '../../../config/index.js';
import { loadProvisioningConfig } from '../../../config/provisioning-config.js';
import { logFailure } from '../../../platform/audit/cli/log-failure.js';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { createKeyPort } from '../../../platform/crypto/key-port.factory.js';
import { createKeyProof, createPersonDataKeys } from '../../../platform/crypto/key-services.js';
import { createKeyStore } from '../../../platform/crypto/key-store/key-store.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { registerSensitiveEnvironment } from '../../../platform/redaction/registered-values.js';
import {
  inviteFirstAdministrator,
  ProvisioningRefused,
} from '../provisioning/first-administrator.js';
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import { UserInvitationRepository } from '../repositories/user-invitation.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import { CompanyRoleRepository } from '../repositories/company-role.repository.js';
import { StaffRoleRemoval } from '../services/staff-role-removal.js';
import { InvitationJournal } from '../services/invitation-journal.js';
import { InvitationTokens } from '../services/invitation-tokens.js';
import { UserService } from '../services/user.service.js';
import { firstAdminArguments, USAGE, UsageError } from './first-admin-arguments.js';

const EXIT_REFUSED = 1;
const EXIT_ERROR = 2;
const ARGS_FROM = 2;

const logger = new PinoLogger({
  pinoHttp: { messageKey: 'message', base: { service: 'install-first-admin' } },
});

async function main(): Promise<void> {
  // Before anything connects: a wrong flag changes nothing.
  const request = firstAdminArguments(process.argv.slice(ARGS_FROM));
  registerSensitiveEnvironment(process.env);
  const { ownerDatabaseUrl, webOrigin, apiEnvironment } = loadProvisioningConfig(process.env);
  const config = loadConfig(apiEnvironment);
  const open = (url: string): Database =>
    new Database(
      createPool({ ...config.database, url, poolMax: 1 }, (error) => {
        logFailure(logger.logger, error, 'Idle database client error');
      }),
      config.database.statementTimeoutMs,
    );
  const owner = open(ownerDatabaseUrl);
  const app = open(config.database.url);
  try {
    const keyPort = createKeyPort(config, createKeyStore(config.keyStore));
    const proof = createKeyProof(config, app, keyPort, logger);
    const users = new UserService(
      app,
      new UserRepository(),
      new OrganisationRepository(),
      new UserInvitationRepository(),
      new InvitationTokens(),
      createPersonDataKeys(config, keyPort, proof, logger),
      new InvitationJournal(app, new AuditWriter(), logger),
      new StaffRoleRemoval(new CompanyRoleRepository(), new AuditWriter()),
      logger,
    );
    const invitation = await inviteFirstAdministrator(
      // The proof needs the tenant, so it runs once the records exist and before a key is made.
      { owner, users, beforeInvitation: () => proof.ensure() },
      request,
    );
    const { token, ...ids } = invitation;
    // Ids only: names, the address and the token stay out of the log.
    logger.info(ids, 'The invitation of the first administrator is issued');
    // The one place the token appears. Not through the logger, which may be shipped elsewhere.
    process.stdout.write(`${webOrigin}/invitation#${token}\n`);
  } finally {
    await app.onApplicationShutdown();
    await owner.onApplicationShutdown();
  }
}

main().catch((error: unknown) => {
  if (error instanceof ProvisioningRefused) {
    logger.error({ code: error.code }, `${error.message} Nothing was changed.`);
    process.exitCode = EXIT_REFUSED;
    return;
  }
  if (error instanceof UsageError) logger.error({ usage: USAGE }, error.message);
  // Names the variables and what is wrong with each; never a value.
  else if (error instanceof ConfigValidationError) logger.error(error.message);
  else logFailure(logger.logger, error, 'The first administrator could not be invited');
  process.exitCode = EXIT_ERROR;
});
