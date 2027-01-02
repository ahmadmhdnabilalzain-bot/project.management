import { createHash } from 'node:crypto';
import { documentSendRequestedV1, type SendFailureCode } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { MAX_DELIVERY_ATTEMPTS } from '../../../platform/events/consumers/retry-policy.js';
import type { DocumentJobStorage } from '../../../platform/documents/jobs/deferred-document-jobs.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { EmailAttachment, EmailTransport } from '../../../platform/email/email-transport.js';
import { EffectFailure } from '../../../platform/events/consumers/effect-failure.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import { createTableJobStore } from '../../../platform/events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../../platform/events/consumers/outside-effect.js';
import type { SeatReader } from '../../platform/notifications/seat-reader.js';
import { SubmittalRepository } from '../submittals/submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE } from '../submittals/submittal.schema.js';
import type { ContactAddresses } from './contact-address.js';
import { sendMessage, type SendContent } from './send-message.js';
import { assertSendable } from './send-rules.js';
import { SendRepository } from './send.repository.js';
import { submittalSends } from './send.schema.js';

export const SUBMITTAL_SEND_CONSUMER = 'documents.send';
const TIMEOUT_MS = 90_000;
const LEASE_MS = 150_000;
const PDF = 'application/pdf';

/** What the worker sends with. Null while it has no mail server or no sealing key. */
export interface MailSettings {
  readonly transport: EmailTransport;
  readonly addresses: ContactAddresses;
}

export interface DeferredMail {
  bind(settings: MailSettings): void;
  current(): MailSettings | null;
}

export function deferredMail(): DeferredMail {
  let bound: MailSettings | null = null;
  return {
    bind: (settings) => {
      bound = settings;
    },
    current: () => bound,
  };
}

export interface SendConsumerDependencies {
  readonly mail: Pick<DeferredMail, 'current'>;
  readonly storage: Pick<DocumentJobStorage, 'readBytes'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  /** For the handover marker, written around the network call. */
  readonly database: Pick<Database, 'withScope'>;
  /** The sender's seat, read as a request of theirs would read it. */
  readonly seats: SeatReader;
  readonly now?: () => Date;
}

interface Outgoing {
  /** Which try this is, of as many as a delivery gets. */
  readonly attempt: number;
  readonly content: SendContent;
  readonly scope: { tenantId: string; projectId: string; partyOrgId: string };
  readonly contactId: string;
  readonly address: { sealed: Uint8Array; keyId: string };
  readonly files: readonly {
    filename: string;
    storageKey: string;
    sha256: string;
    sizeBytes: number;
  }[];
}

type Input = { readonly stop: SendFailureCode } | { readonly outgoing: Outgoing };

const stop = (code: SendFailureCode): Input => ({ stop: code });

/** How long a send may wait before it is too old to leave without being asked for again. */
export const MAX_WAIT_MS = 24 * 3_600_000;

/** Why a rule of the route no longer holds, as the sender reads it. */
const STOPS: Readonly<Record<string, SendFailureCode>> = {
  FORBIDDEN: 'SEND_SENDER_INACTIVE',
  NOT_FOUND: 'SEND_SENDER_INACTIVE',
  CONTACT_UNCONFIRMED: 'SEND_CONTACT_RETIRED',
  REFERENCE_INVALID: 'SEND_CONTACT_RETIRED',
  FILE_NOT_SENDABLE: 'SEND_FILE_CHANGED',
  ATTACHMENTS_TOO_LARGE: 'SEND_FILE_CHANGED',
  ANSWER_NOT_RETURNED: 'SEND_NOT_ALLOWED',
  ANSWER_SUPERSEDED: 'SEND_ANSWER_SUPERSEDED',
  NOT_SUBCONTRACTOR_WORK: 'SEND_NOT_ALLOWED',
};

interface Preparation {
  readonly repository: SendRepository;
  readonly submittals: SubmittalRepository;
  readonly seats: SeatReader;
  readonly now: () => Date;
}

async function prepare(deps: Preparation, tx: TenantTransaction, sendId: string): Promise<Input> {
  const { repository, now } = deps;
  const row = await repository.outgoing(tx, sendId);
  if (row === null) return stop('SEND_FAILED');
  const { send } = row;
  if (now().getTime() - send.createdAt.getTime() > MAX_WAIT_MS) return stop('SEND_TOO_OLD');
  const { tenantId, projectId } = send;
  const seat = await deps.seats(tx, { tenantId, projectId, userId: send.sentBy });
  if (seat?.principal.orgId !== send.ownerOrgId) return stop('SEND_SENDER_INACTIVE');
  const recorded = await repository.filesOf(tx, [send.id]);
  const attempt = await repository.countAttempt(tx, send.id);
  const attachmentIds = recorded.map((file) => file.attachmentId);
  // A dead letter replayed after the sender has sent the same thing again stays where it is.
  if (attempt > 1 && (await repository.hasSameSince(tx, send, attachmentIds))) {
    return stop('SEND_REPLACED');
  }
  try {
    // The same rules as the route's, asked of the seat the sender holds now.
    const { contact, files } = await assertSendable(deps, tx, {
      principal: seat.principal,
      projectId,
      submittalId: send.submittalId,
      revisionNo: row.revisionNo,
      contactId: send.contactId,
      attachmentIds,
      now: now(),
    });
    const { emailSealed, sealingKeyId } = contact;
    if (emailSealed === null || sealingKeyId === null) return stop('SEND_CONTACT_RETIRED');
    const unchanged = files.every((file) =>
      recorded.some(
        (entry) => entry.attachmentId === file.attachmentId && entry.sha256 === file.sha256,
      ),
    );
    if (!unchanged) return stop('SEND_FILE_CHANGED');
    return {
      outgoing: {
        attempt,
        scope: { tenantId, projectId, partyOrgId: send.ownerOrgId },
        contactId: contact.id,
        address: { sealed: emailSealed, keyId: sealingKeyId },
        files,
        content: {
          projectName: row.projectName,
          reference: row.reference ?? '',
          transmittalRef: row.transmittalRef,
          titleEn: row.titleEn,
          titleAr: row.titleAr,
          revisionNo: row.revisionNo,
          senderName: row.senderName,
          companyName: row.companyName,
          filenames: files.map((file) => file.filename),
          note: send.note,
        },
      },
    };
  } catch (error) {
    const code = error instanceof DomainError ? STOPS[error.code] : undefined;
    if (code === undefined) throw error;
    return stop(code);
  }
}

const permanent = (code: SendFailureCode) => new EffectFailure(code, { retryable: false });

/**
 * No delivery follows the last one, so what would have been tried again ends here, with its
 * reason, and a replay of the dead letter finds it finished.
 */
async function endingAfterLastTry(attempt: number, work: () => Promise<null>): Promise<null> {
  try {
    return await work();
  } catch (error) {
    const isFinal = error instanceof EffectFailure && !error.retryable;
    if (attempt < MAX_DELIVERY_ATTEMPTS || isFinal) throw error;
    const unreached = error instanceof EffectFailure && error.code === 'SEND_SERVER_UNAVAILABLE';
    throw permanent(unreached ? 'SEND_NEVER_REACHED' : 'SEND_FAILED');
  }
}

async function attachments(
  storage: SendConsumerDependencies['storage'],
  files: Outgoing['files'],
  signal: AbortSignal,
): Promise<EmailAttachment[]> {
  const read: EmailAttachment[] = [];
  // One after the other: together they are at most the size of one message.
  for (const file of files) {
    const content = await storage.readBytes(file.storageKey, file.sizeBytes, signal);
    if (createHash('sha256').update(content).digest('hex') !== file.sha256) {
      throw permanent('SEND_FILE_CHANGED');
    }
    read.push({ filename: file.filename, contentType: PDF, content });
  }
  return read;
}

async function hand(
  deps: SendConsumerDependencies,
  repository: SendRepository,
  input: Input,
  jobId: string,
  effectId: string,
  signal: AbortSignal,
): Promise<null> {
  if ('stop' in input) throw permanent(input.stop);
  const mail = deps.mail.current();
  if (mail === null) throw permanent('SEND_NOT_CONFIGURED');
  const { outgoing } = input;
  const to = mail.addresses.open(outgoing.address, {
    tenantId: outgoing.scope.tenantId,
    contactId: outgoing.contactId,
  });
  if (to === null) throw permanent('SEND_ADDRESS_UNREADABLE');
  const files = await attachments(deps.storage, outgoing.files, signal);
  // Written first: a run that finds it cannot know what became of the earlier one.
  const isFirst = await deps.database.withScope(outgoing.scope, (tx) =>
    repository.claimHandover(tx, jobId),
  );
  if (!isFirst) throw permanent('SEND_OUTCOME_UNKNOWN');
  const outcome = await mail.transport.send(
    {
      to,
      ...sendMessage(outgoing.content),
      messageId: effectId.replaceAll(':', '.'),
      attachments: files,
    },
    signal,
  );
  if (outcome === 'unknown') throw permanent('SEND_OUTCOME_UNKNOWN');
  if (outcome === 'address_refused') throw permanent('SEND_ADDRESS_REFUSED');
  if (outcome === 'refused') throw permanent('SEND_SERVER_REFUSED');
  if (outcome === 'unavailable') {
    // Certainly not taken, so this one may be tried again.
    await deps.database.withScope(outgoing.scope, (tx) => repository.releaseHandover(tx, jobId));
    throw new EffectFailure('SEND_SERVER_UNAVAILABLE', { retryable: true });
  }
  return null;
}

const payloadOf = (event: ConsumedEvent) => documentSendRequestedV1.payload.parse(event.payload);

/** Hands a send to the mail server, acting as the company that sends. */
export function submittalSendConsumer(
  deps: SendConsumerDependencies,
): OutsideEffectConsumerDefinition {
  const repository = new SendRepository();
  const preparation: Preparation = {
    repository,
    submittals: new SubmittalRepository(),
    seats: deps.seats,
    now: deps.now ?? (() => new Date()),
  };
  return defineOutsideEffectConsumer<Input, null>({
    name: SUBMITTAL_SEND_CONSUMER,
    module: 'document-control',
    subscribes: [documentSendRequestedV1.type],
    projectBound: [documentSendRequestedV1.type],
    ordering: 'none',
    maxAttempts: MAX_DELIVERY_ATTEMPTS,
    runAs: { systemCapability: SUBMITTAL_SEND_CONSUMER },
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(submittalSends),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).send_id,
    prepare: ({ tx, jobId }) => prepare(preparation, tx, jobId),
    effect: ({ input, effectId, signal }) =>
      endingAfterLastTry('stop' in input ? 0 : input.outgoing.attempt, () =>
        // The effect id ends in the job id.
        hand(deps, repository, input, effectId.slice(effectId.indexOf(':') + 1), effectId, signal),
      ),
    record: async ({ tx, jobId }) => {
      const row = await repository.outgoing(tx, jobId);
      if (row === null) return;
      await deps.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        action: 'submittal.send_handed_to_mail_server',
        recordType: SUBMITTAL_RECORD_TYPE,
        recordId: row.send.submittalId,
        after: { sendId: jobId, contactId: row.send.contactId },
      });
    },
  });
}
