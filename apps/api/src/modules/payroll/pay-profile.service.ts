import {
  PAYROLL_PROBLEM_CODES,
  type PayPerson,
  type PayProfile,
  type PayProfilePage,
  type PayProfileQuery,
  PROBLEM_CODES,
  type SavePayProfile,
} from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { ColumnEncryption } from '../../platform/crypto/column-encryption.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import {
  insertProfile,
  newestProfiles,
  type OwnWorker,
  ownWorkers,
  type PayProfileRow,
} from './pay-profile.repository.js';
import { openWage, sealedProfileRow } from './pay-profile.store.js';
import { assertNotSuspended, mayPay, type PayActor, payScope } from './pay-run.actor.js';

const staleRevision = () =>
  new DomainError(
    PROBLEM_CODES.staleVersion,
    409,
    'These pay terms changed since you read them. Read them again.',
  );

/** A company's pay terms for its own workers. Every statement runs in the company's own scope. */
@Injectable()
export class PayProfileService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(ColumnEncryption) private readonly encryption: ColumnEncryption,
    @InjectPinoLogger(PayProfileService.name) private readonly logger: PinoLogger,
  ) {}

  /** Reading wages is audited: who and how many. */
  list(actor: PayActor, query: PayProfileQuery): Promise<PayProfilePage> {
    assertNotSuspended(actor);
    return this.database.withScope(payScope(actor), async (tx) => {
      const found = await ownWorkers(tx, actor.orgId, {
        after: query.cursor,
        limit: query.limit + 1,
      });
      const shown = found.slice(0, query.limit);
      const profiles = await newestProfiles(
        tx,
        actor.orgId,
        shown.map((worker) => worker.workerId),
      );
      const items: PayPerson[] = [];
      // One at a time: the transaction has one connection.
      for (const worker of shown) {
        items.push(await this.personOf(tx, worker, profiles.get(worker.workerId)));
      }
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: actor.userId,
        action: 'pay_profile.list_read',
        recordType: 'organisation',
        recordId: actor.orgId,
        after: { workers: items.length },
      });
      return {
        items,
        nextCursor: found.length > query.limit ? (shown.at(-1)?.workerId ?? null) : null,
        mayEdit: mayPay(actor, 'payroll:prepare'),
      };
    });
  }

  /** Adds a revision on top of the one the caller saw. */
  save(actor: PayActor, workerId: string, terms: SavePayProfile): Promise<PayPerson> {
    return this.database.withScope(payScope(actor), async (tx) => {
      const [worker] = await ownWorkers(tx, actor.orgId, { id: workerId });
      if (!worker) {
        throw new DomainError(
          PAYROLL_PROBLEM_CODES.payProfileNotOwnWorker,
          422,
          'Pay terms are kept for your own workers only.',
        );
      }
      const newest = (await newestProfiles(tx, actor.orgId, [workerId])).get(workerId);
      if ((newest?.revision ?? null) !== terms.expectedRevision) throw staleRevision();
      const row = await sealedProfileRow(
        tx,
        this.encryption,
        { tenantId: actor.tenantId, ownerOrgId: actor.orgId, actorUserId: actor.userId },
        worker,
        terms,
      );
      if (!(await insertProfile(tx, row))) throw staleRevision();
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: actor.userId,
        action: 'pay_profile.saved',
        recordType: 'pay_profile',
        recordId: row.id,
        // The log keeps a hash of this, salted so that no wage can be guessed from it.
        after: { salt: row.traceSalt, workerId, revision: row.revision, terms },
      });
      this.logger.info({ profileId: row.id, revision: row.revision }, 'Pay terms saved');
      const { expectedRevision: _seen, ...saved } = terms;
      return {
        workerId,
        fullName: worker.fullName,
        profile: { ...saved, revision: row.revision },
      };
    });
  }

  private async personOf(
    tx: TenantTransaction,
    worker: OwnWorker,
    row: PayProfileRow | undefined,
  ): Promise<PayPerson> {
    const { workerId, fullName } = worker;
    return {
      workerId,
      fullName,
      profile: row === undefined ? null : await this.profileOf(tx, row),
    };
  }

  private async profileOf(tx: TenantTransaction, row: PayProfileRow): Promise<PayProfile> {
    return {
      revision: row.revision,
      effectiveMonth: row.effectiveFrom.slice(0, 7),
      startDate: row.startDate,
      endDate: row.endDate,
      dailyMinutes: row.dailyMinutes,
      restDay: row.restDay,
      shiftWorker: row.shiftWorker,
      unpaidBreakMinutes: row.unpaidBreakMinutes,
      wage: await openWage(tx, this.encryption, row),
    };
  }
}
