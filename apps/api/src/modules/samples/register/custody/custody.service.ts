import {
  addCustodyEventRoute,
  type CustodyEventRequest,
  type CustodyLog,
  MAX_CUSTODY_EVENTS,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import type { Database } from '../../../../platform/database/database.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../../platform/events/clock.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../../../platform/idempotency/index.js';
import type { SubmittalRepository } from '../../../document-control/index.js';
import { badSampleReference } from '../../sample.errors.js';
import type { RegisterAccess } from '../register.access.js';
import { approvedSampleNotAllowed, approvedSampleNotFound } from '../register.errors.js';
import type { EntryRow, RegisterRepository } from '../register.repository.js';
import type { RegisterRequest } from '../register.service.js';
import { custodyClosed, custodyLogFull } from './custody.errors.js';
import { recordCustody } from './custody.record.js';
import type { CustodyRepository } from './custody.repository.js';
import { isGone } from './custody.rules.js';

export interface CustodyServiceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly register: RegisterRepository;
  readonly custody: CustodyRepository;
  readonly submittals: Pick<SubmittalRepository, 'locationPath'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

export interface CustodyAnswer {
  readonly status: number;
  readonly replayed: boolean;
  readonly body: CustodyLog;
}

export class CustodyService {
  constructor(private readonly dependencies: CustodyServiceDependencies) {}

  list({ caller, projectId }: RegisterRequest, entryId: string): Promise<CustodyLog> {
    const { database, register, custody } = this.dependencies;
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return database.withScope(scope, async (tx) => {
      if ((await register.find(tx, entryId)) === null) throw approvedSampleNotFound();
      return { data: await custody.log(tx, entryId) };
    });
  }

  /** Commits with its idempotency key, so a repeated request records one entry. */
  async add(
    request: RegisterRequest,
    entryId: string,
    keyHeader: string | undefined,
    event: CustodyEventRequest,
  ): Promise<CustodyAnswer> {
    const { caller, projectId, access } = request;
    const key = parseIdempotencyKey(keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    const { response, replayed } = await this.dependencies.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope: { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: addCustodyEventRoute.path,
          pathParams: { projectId, approvedSampleId: entryId },
          body: event,
        }),
      },
      async (tx) => ({
        status: 201,
        headers: { 'content-type': 'application/json' },
        body: await this.addIn(tx, request, entryId, event),
      }),
      // A stored answer is given again only to somebody who may still record a move.
      async (tx) => {
        await this.entryFor(tx, access, entryId);
      },
    );
    return { status: response.status, replayed, body: response.body as CustodyLog };
  }

  private async addIn(
    tx: TenantTransaction,
    request: RegisterRequest,
    entryId: string,
    event: CustodyEventRequest,
  ): Promise<CustodyLog> {
    const { register, custody, audit, clock, logger } = this.dependencies;
    const entry = await this.entryFor(tx, request.access, entryId);
    if (isGone(entry)) throw custodyClosed();
    const log = await custody.log(tx, entryId);
    if (log.length >= MAX_CUSTODY_EVENTS) throw custodyLogFull();
    await this.checkReferences(tx, request.projectId, event);
    const custodyId = await recordCustody({ custody, register }, tx, entry, event, {
      userId: request.caller.userId,
      at: clock.now(),
      seq: (log.at(-1)?.seq ?? 0) + 1,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: request.caller.userId,
      action: 'approved_sample.custody_recorded',
      recordType: 'approved_sample',
      recordId: entryId,
      after: { custodyId, ...event },
    });
    logger.info(
      { projectId: request.projectId, approvedSampleId: entryId, eventKind: event.eventKind },
      'Sample custody recorded',
    );
    return { data: await custody.log(tx, entryId) };
  }

  /** The entry, locked, if the caller may record a move of it. */
  private async entryFor(
    tx: TenantTransaction,
    access: RegisterAccess,
    entryId: string,
  ): Promise<EntryRow> {
    const { register } = this.dependencies;
    const entry = await register.lock(tx, entryId);
    if (entry === null) throw approvedSampleNotFound();
    if (!access.mayRecordCustody(await register.attributes(tx, entry))) {
      throw approvedSampleNotAllowed();
    }
    return entry;
  }

  private async checkReferences(
    tx: TenantTransaction,
    projectId: string,
    { holderOrganisationId, placeLocationNodeId }: CustodyEventRequest,
  ): Promise<void> {
    const { custody, submittals } = this.dependencies;
    if (!(await custody.isProjectParty(tx, projectId, holderOrganisationId))) {
      throw badSampleReference('holderOrganisationId', 'holding company');
    }
    if (placeLocationNodeId === null) return;
    if ((await submittals.locationPath(tx, projectId, placeLocationNodeId)) === null) {
      throw badSampleReference('placeLocationNodeId', 'location');
    }
  }
}
