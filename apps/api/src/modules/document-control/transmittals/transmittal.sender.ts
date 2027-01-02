/**
 * A transmittal a person sends (design 02 §2.8), born issued. It releases nothing: every company
 * addressed must already hold each document listed. Releasing one is the work of its own module.
 */
import {
  PROBLEM_CODES,
  type SendFromList,
  type SendTransmittal,
  type TransmittalAddressee,
} from '@pm/contracts';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  distributionListMembers,
  distributionLists,
  recordPartyGrant,
  transmittals,
} from '../../../platform/database/schema/index.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import {
  fingerprintRequest,
  type IdempotencyResult,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import { type Addressee, assertAddressable } from './addressees.js';
import { type SendableFile, sendableFiles } from './transmittal-items.js';
import type { SendByHand, TransmittalIssuer } from './transmittal.issuer.js';
import type { TransmittalReader, TransmittalService } from './transmittal.service.js';

export interface TransmittalSeat extends TransmittalReader {
  readonly scope: RequestScope;
}

/** What identifies one send, for its `Idempotency-Key`. */
export interface SendRequest {
  readonly keyHeader: string | undefined;
  readonly routeTemplate: string;
}

export interface TransmittalSenderDependencies {
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly issuer: Pick<TransmittalIssuer, 'issueByHand'>;
  readonly transmittals: Pick<TransmittalService, 'detail'>;
  readonly clock: Pick<Clock, 'now'>;
}

type Send = Omit<SendByHand, 'tenantId' | 'projectId' | 'fromOrgId' | 'items' | 'recipients'> & {
  readonly attachmentIds: readonly string[];
  readonly addressees: readonly TransmittalAddressee[];
};

const invalid = (message: string) => new DomainError(PROBLEM_CODES.referenceInvalid, 422, message);

export class TransmittalSender {
  constructor(private readonly deps: TransmittalSenderDependencies) {}

  send(seat: TransmittalSeat, request: SendRequest, input: SendTransmittal) {
    return this.once(seat, request, input, () =>
      Promise.resolve({
        ...sentAs(input),
        origin: 'manual' as const,
        purpose: input.purpose,
        addressees: input.recipients,
      }),
    );
  }

  sendFromList(seat: TransmittalSeat, request: SendRequest, input: SendFromList) {
    return this.once(seat, request, input, async (tx) => {
      const list = await listOf(tx, seat.projectId, input.distributionListId);
      return {
        ...sentAs(input),
        origin: 'from_list' as const,
        purpose: input.purpose ?? list.purpose,
        addressees: list.members,
      };
    });
  }

  private once(
    seat: TransmittalSeat,
    { keyHeader, routeTemplate }: SendRequest,
    body: object,
    read: (tx: TenantTransaction) => Promise<Send>,
  ): Promise<IdempotencyResult> {
    const key = parseIdempotencyKey(keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { tenantId, userId, projectId, scope } = seat;
    return this.deps.idempotency.execute(
      {
        tenantId,
        userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate,
          pathParams: { projectId },
          body,
        }),
      },
      async (tx) => {
        const id = await this.write(tx, seat, await read(tx));
        return {
          status: 201,
          headers: { 'content-type': 'application/json' },
          body: await this.deps.transmittals.detail(tx, seat, id),
        };
      },
    );
  }

  private async write(tx: TenantTransaction, seat: TransmittalSeat, send: Send): Promise<string> {
    const { attachmentIds, addressees, ...rest } = send;
    const today = dubaiDateOf(this.deps.clock.now());
    if (rest.responseRequiredBy !== undefined && rest.responseRequiredBy < today) {
      throw new DomainError(
        PROBLEM_CODES.validationFailed,
        422,
        'An answer cannot be wanted before today.',
      );
    }
    const recipients = await assertAddressable(tx, seat, addressees);
    const files = await sendableFiles(tx, attachmentIds);
    const scopes = files.map((file) => file.scope);
    if (
      files.length !== attachmentIds.length ||
      !seat.access.mayView(scopes) ||
      !seat.access.maySend(scopes)
    ) {
      throw invalid('A file named is not one you can send.');
    }
    await assertEntitled(tx, files, recipients);
    if (rest.correctsTransmittalId !== undefined) {
      await assertOwn(tx, seat, rest.correctsTransmittalId);
    }
    const { tenantId, projectId, orgId: fromOrgId, userId } = seat;
    return this.deps.issuer.issueByHand(
      tx,
      { userId },
      {
        ...rest,
        tenantId,
        projectId,
        fromOrgId,
        items: files.map((file) => file.item),
        recipients,
      },
    );
  }
}

const sentAs = ({
  items,
  responseRequiredBy,
  correctsTransmittalId,
}: SendFromList | SendTransmittal) => ({
  attachmentIds: items.map((item) => item.attachmentId),
  responseRequiredBy,
  correctsTransmittalId,
});

/** A live list of the caller's company: row security shows no other. */
async function listOf(tx: TenantTransaction, projectId: string, id: string) {
  const [list] = await tx
    .select({ purpose: distributionLists.purposeDefault })
    .from(distributionLists)
    .where(
      and(
        eq(distributionLists.projectId, projectId),
        eq(distributionLists.id, id),
        isNull(distributionLists.retiredAt),
      ),
    );
  if (list === undefined) throw invalid('No such distribution list.');
  const members = await tx
    .select({
      participantId: distributionListMembers.participantId,
      kind: distributionListMembers.kind,
    })
    .from(distributionListMembers)
    .where(eq(distributionListMembers.listId, id))
    .orderBy(asc(distributionListMembers.participantId));
  return {
    purpose: list.purpose as SendTransmittal['purpose'],
    members: members as TransmittalAddressee[],
  };
}

async function assertEntitled(
  tx: TenantTransaction,
  files: readonly SendableFile[],
  recipients: readonly Addressee[],
): Promise<void> {
  const held = await tx
    .select({
      recordType: recordPartyGrant.recordType,
      recordId: recordPartyGrant.recordId,
      orgId: recordPartyGrant.orgId,
    })
    .from(recordPartyGrant)
    .where(
      and(
        inArray(
          recordPartyGrant.recordId,
          files.map((file) => file.item.recordId),
        ),
        inArray(
          recordPartyGrant.orgId,
          recipients.map((recipient) => recipient.orgId),
        ),
      ),
    );
  const holds = new Set(held.map((row) => `${row.recordType}/${row.recordId}/${row.orgId}`));
  const everyone = files.every(({ item }) =>
    recipients.every(({ orgId }) => holds.has(`${item.recordType}/${item.recordId}/${orgId}`)),
  );
  if (!everyone) {
    throw new DomainError(
      PROBLEM_CODES.transmittalRecipientNotEntitled,
      422,
      'A company addressed may not read one of the documents. Share it with them first.',
    );
  }
}

async function assertOwn(
  tx: TenantTransaction,
  { projectId, orgId }: TransmittalSeat,
  id: string,
): Promise<void> {
  const [row] = await tx
    .select({ id: transmittals.id })
    .from(transmittals)
    .where(
      and(
        eq(transmittals.projectId, projectId),
        eq(transmittals.id, id),
        eq(transmittals.ownerOrgId, orgId),
      ),
    );
  if (row === undefined) throw invalid('Only a transmittal of your company can be corrected.');
}
