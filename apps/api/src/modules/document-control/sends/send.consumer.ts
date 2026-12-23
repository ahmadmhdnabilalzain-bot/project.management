import { createHash } from 'node:crypto';
import { documentSendRequestedV1 } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { DocumentJobStorage } from '../../../platform/documents/jobs/deferred-document-jobs.js';
import type { EmailAttachment, EmailTransport } from '../../../platform/email/email-transport.js';
import { EffectFailure } from '../../../platform/events/consumers/effect-failure.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import { createTableJobStore } from '../../../platform/events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../../platform/events/consumers/outside-effect.js';
import { SUBMITTAL_RECORD_TYPE } from '../submittals/submittal.schema.js';
import type { ContactAddresses } from './contact-address.js';
import { sendMessage, type SendContent } from './send-message.js';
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
}

interface Outgoing {
  readonly content: SendContent;
  readonly tenantId: string;
  readonly contactId: string;
  readonly address: { sealed: Uint8Array; keyId: string };
  readonly files: readonly {
    filename: string;
    storageKey: string;
    sha256: string;
    sizeBytes: number;
  }[];
}

type Input = { readonly stop: string } | { readonly outgoing: Outgoing };

const stop = (code: string): Input => ({ stop: code });

async function prepare(
  repository: SendRepository,
  tx: TenantTransaction,
  sendId: string,
): Promise<Input> {
  const row = await repository.outgoing(tx, sendId);
  if (row === null) return stop('SEND_FAILED');
  const { send, contact } = row;
  const sender = { userId: send.sentBy, orgId: send.ownerOrgId, projectId: send.projectId };
  if (!(await repository.stillSends(tx, sender))) return stop('SEND_SENDER_INACTIVE');
  const { emailSealed, sealingKeyId } = contact;
  if (contact.state !== 'confirmed' || emailSealed === null || sealingKeyId === null) {
    return stop('SEND_CONTACT_RETIRED');
  }
  const recorded = await repository.filesOf(tx, [send.id]);
  const stored = await repository.files(
    tx,
    recorded.map((file) => file.attachmentId),
  );
  const files = recorded.flatMap((file) => {
    const now = stored.find((entry) => entry.attachmentId === file.attachmentId);
    return now?.sha256 !== file.sha256 ? [] : [{ ...now, filename: file.filename }];
  });
  if (files.length !== recorded.length) return stop('SEND_FILE_CHANGED');
  return {
    outgoing: {
      tenantId: send.tenantId,
      contactId: contact.id,
      address: { sealed: emailSealed, keyId: sealingKeyId },
      files,
      content: {
        projectName: row.projectName,
        reference: row.reference ?? '',
        title: row.titleEn ?? row.titleAr ?? '',
        revisionNo: row.revisionNo,
        senderName: row.senderName,
        companyName: row.companyName,
        filenames: files.map((file) => file.filename),
        note: send.note,
      },
    },
  };
}

const permanent = (code: string) => new EffectFailure(code, { retryable: false });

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
  input: Input,
  effectId: string,
  signal: AbortSignal,
): Promise<null> {
  if ('stop' in input) throw permanent(input.stop);
  const mail = deps.mail.current();
  if (mail === null) throw permanent('SEND_NOT_CONFIGURED');
  const { outgoing } = input;
  const files = await attachments(deps.storage, outgoing.files, signal);
  const to = mail.addresses.open(outgoing.address, {
    tenantId: outgoing.tenantId,
    contactId: outgoing.contactId,
  });
  const outcome = await mail.transport.send(
    {
      to,
      ...sendMessage(outgoing.content),
      // The same for every attempt, so that a repeat can be folded.
      messageId: effectId.replaceAll(':', '.'),
      attachments: files,
    },
    signal,
  );
  if (outcome === 'address_refused') throw permanent('SEND_ADDRESS_REFUSED');
  if (outcome === 'refused') throw permanent('SEND_SERVER_REFUSED');
  if (outcome === 'unavailable') {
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
  return defineOutsideEffectConsumer<Input, null>({
    name: SUBMITTAL_SEND_CONSUMER,
    module: 'document-control',
    subscribes: [documentSendRequestedV1.type],
    projectBound: [documentSendRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: SUBMITTAL_SEND_CONSUMER },
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(submittalSends),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).send_id,
    prepare: ({ tx, jobId }) => prepare(repository, tx, jobId),
    effect: ({ input, effectId, signal }) => hand(deps, input, effectId, signal),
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
