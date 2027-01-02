import { randomUUID } from 'node:crypto';
import {
  buildEnvelope,
  buildStatement,
  canonicalBytes,
  type ChannelFields,
  hashChannelFields,
  type IntentText,
  hmacSha256Hex,
  sealEnvelope,
  type SealKeyPort,
  sha256Hex,
} from '@pm/signature-core';
import { getTableName } from 'drizzle-orm';
import type { ColumnEncryption } from '../../../platform/crypto/column-encryption.js';
import type { DataKey } from '../../../platform/crypto/person-data-keys.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { truncateAddress } from '../domain/client-address.js';
import type { Signer } from '../domain/commit-checks.js';
import { channelFieldsOf, storedColumnBytes } from '../domain/evidence-bytes.js';
import { EVIDENCE, type RecordClass } from '../evidence-tables.js';
import type { Authentication, SignableRecord, SignerDescription } from '../ports.js';
import type { SignatureRows } from '../signature-commit.repository.js';
import { SignatureRefusedError } from '../signature.errors.js';

/** What the client says of itself. Kept sealed or classified, never trusted for a decision. */
export interface SigningClient {
  readonly channel: ChannelFields['channel'];
  readonly appVersion: string;
  readonly platformClass: string;
  readonly browserFamily: string;
  readonly osFamily: string;
  /** As the server sees it, not as the body says it. */
  readonly address: string;
  readonly installId: string;
  readonly deviceTime: Date;
  readonly geo: Uint8Array | null;
}

export interface EvidenceFacts {
  readonly projectId: string;
  readonly signer: Signer;
  readonly signerDescription: SignerDescription;
  readonly record: SignableRecord;
  /** Decides which set of evidence tables holds the rows. */
  readonly recordClass: RecordClass;
  readonly intent: IntentText;
  readonly localeShown: 'en' | 'ar';
  readonly mark: { readonly kind: 'drawn' | 'typed' | 'none'; readonly sha256: string | null };
  readonly authentication: Authentication;
  readonly client: SigningClient;
  readonly signedAt: Date;
  readonly previousEvidenceSha256: string | null;
  readonly sealKid: string;
  readonly challengeId: string;
}

export interface EvidenceTools {
  readonly sealer: SealKeyPort;
  readonly columns: Pick<ColumnEncryption, 'encrypt'>;
  /** The signer's current data key, for the HMACs. */
  readonly dataKey: DataKey;
}

/** Builds, seals and lays out one signature as the three rows that hold it. */
export async function buildSignatureRows(
  tx: TenantTransaction,
  facts: EvidenceFacts,
  tools: EvidenceTools,
): Promise<SignatureRows> {
  const { record, signer, authentication, signedAt } = facts;
  const scope = {
    tenantId: signer.tenantId,
    projectId: facts.projectId,
    recordType: record.recordType,
    recordId: record.recordId,
  };
  const eventId = randomUUID();
  const subjectId = randomUUID();
  const snapshot = Buffer.from(record.snapshot);
  const detail = await privateRow(tx, facts, tools, { ...scope, signatureEventId: eventId });
  const { key: hmacKey, snapshotHmac } = detail;

  const statement = buildStatement({
    kind: facts.intent.kind as 'signature' | 'acknowledgement',
    tenantId: scope.tenantId,
    projectId: scope.projectId,
    context: record.context,
    subject: {
      recordType: record.recordType,
      recordId: record.recordId,
      ref: record.ref,
      version: { scheme: 'rowVersion', value: record.rowVersion },
      snapshotSchemaVersion: record.snapshotSchemaVersion,
      snapshotSha256: sha256Hex(snapshot),
      attachments: [...record.attachments],
    },
    signer: {
      userId: signer.userId,
      idpIssuer: facts.signerDescription.idpIssuer,
      idpSub: facts.signerDescription.idpSub,
      organisationId: signer.organisationId,
      roleKey: facts.signerDescription.roleKey,
      actingForUserId: null,
      snapshotHmac,
    },
    intent: {
      code: facts.intent.code,
      version: facts.intent.version,
      localeShown: facts.localeShown,
    },
    mark: facts.mark,
    signedAt: signedAt.toISOString(),
  });
  if (statement.kind === 'stamp_application') {
    throw new Error('A stamp application is not signed through this path.');
  }
  const statementBytes = Buffer.from(canonicalBytes(statement));
  const columnsHmac = Object.fromEntries(
    Object.entries(storedColumnBytes(detail.row)).map(([name, bytes]) => [
      name,
      bytes === null ? null : hmacSha256Hex(hmacKey, bytes),
    ]),
  ) as Parameters<typeof buildEnvelope>[0]['columnsHmac'];
  const envelope = buildEnvelope({
    statementSha256: sha256Hex(statementBytes),
    auth: {
      authTime: authentication.authTime.toISOString(),
      acr: authentication.acr,
      issuerClass: authentication.issuerClass,
      stepupRef: authentication.eventId,
    },
    channelSha256: hashChannelFields(channelFieldsOf(detail.row)),
    columnsHmac,
    prevEvidenceSha256: facts.previousEvidenceSha256,
    keyId: facts.sealKid,
  });
  const envelopeBytes = Buffer.from(canonicalBytes(envelope));
  const { sealSignature } = await sealEnvelope(tools.sealer, envelope).catch((cause: unknown) => {
    throw new SignatureRefusedError(
      'keyUnavailable',
      'The signature could not be sealed, so nothing was recorded.',
      { cause },
    );
  });

  return {
    subject: {
      ...scope,
      id: subjectId,
      recordVersion: record.rowVersion,
      snapshotSchemaVersion: record.snapshotSchemaVersion,
      snapshotSha256: sha256Hex(snapshot),
      attachmentManifest: statement.subject.attachments,
    },
    event: {
      ...scope,
      id: eventId,
      kind: statement.kind,
      level: statement.level,
      subjectId,
      signerUserId: signer.userId,
      signerOrganisationId: signer.organisationId,
      roleKey: statement.signer.roleKey,
      intentCode: statement.intent.code,
      intentVersion: statement.intent.version,
      statement: statementBytes,
      statementSha256: sha256Hex(statementBytes),
      envelope: envelopeBytes,
      signedAt,
      authTime: authentication.authTime,
      acr: authentication.acr,
      stepUpEventId: authentication.eventId,
      markKind: statement.mark.kind,
      markSha256: statement.mark.sha256,
      previousEvidenceSha256: facts.previousEvidenceSha256,
      evidenceSha256: sha256Hex(envelopeBytes),
      sealKid: facts.sealKid,
      sealSignature: Buffer.from(sealSignature),
      challengeId: facts.challengeId,
    },
    detail: detail.row,
  };
}

/** The half only the signer's company reads, with the personal values sealed under their key. */
async function privateRow(
  tx: TenantTransaction,
  facts: EvidenceFacts,
  tools: EvidenceTools,
  scope: {
    tenantId: string;
    projectId: string;
    recordType: string;
    recordId: string;
    signatureEventId: string;
  },
) {
  const { client, signer, record, authentication } = facts;
  // The sealed values are bound to the table that holds the row, or they cannot be opened there.
  const table = getTableName(EVIDENCE[facts.recordClass].detail);
  const { keyId, keyMaterial: key } = tools.dataKey;
  const id = randomUUID();
  const seal = async (column: string, plaintext: Uint8Array): Promise<Buffer> =>
    Buffer.from(
      await tools.columns.encrypt(tx, {
        subjectId: signer.userId,
        plaintext,
        binding: { table, column, rowId: id },
      }),
    );
  const name = canonicalBytes({ ...facts.signerDescription.name });
  const row = {
    ...scope,
    id,
    ownerOrgId: signer.organisationId,
    snapshot: Buffer.from(record.snapshot),
    channel: client.channel,
    appVersion: client.appVersion,
    clientPlatformClass: client.platformClass,
    browserFamily: client.browserFamily,
    osFamily: client.osFamily,
    sidHash: authentication.sidHash,
    ipTruncated: truncateAddress(client.address),
    ipEncrypted: await seal('ip_enc', Buffer.from(client.address)),
    installIdHmac: hmacSha256Hex(key, Buffer.from(client.installId)),
    deviceTime: client.deviceTime,
    geoEncrypted: client.geo === null ? null : await seal('geo_enc', client.geo),
    signerSnapshotEncrypted: await seal('signer_snapshot_enc', name),
    columnsHmacKeyId: keyId,
  };
  return { row, key, snapshotHmac: hmacSha256Hex(key, name) };
}
