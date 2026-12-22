import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import {
  buildEnvelope,
  buildStatement,
  canonicalBytes,
  hashChannelFields,
  hmacSha256Hex,
  sealEnvelope,
  type SealKeyPort,
  sha256Hex,
} from '@pm/signature-core';
import {
  channelFieldsOf,
  storedColumnBytes,
} from '../../src/modules/signatures/domain/evidence-bytes.js';
import {
  grtSignatureEvent,
  grtSignedSubject,
} from '../../src/modules/signatures/signature-evidence.schema.js';
import { prvSignatureDetail } from '../../src/modules/signatures/signature-detail.schema.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { IDS } from './workflow-harness.js';

/** Real signature evidence for tests: a statement, an envelope and a seal that verify. */

export const HMAC_KEY = new Uint8Array(32).fill(7);

export function createSealKey(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  const port: SealKeyPort = {
    sign: (_kid, message) => Promise.resolve(new Uint8Array(sign(null, message, privateKey))),
  };
  const { x } = jwk;
  if (x === undefined) throw new Error('the exported Ed25519 key has no public value');
  return { kid, port, publicKeyX: x, jwk };
}

export type SealKey = ReturnType<typeof createSealKey>;

/** A sealed document as a test may bend it. */
export type SealedDocument = Record<string, unknown>;

export interface EvidenceOptions {
  readonly recordId: string;
  readonly key: SealKey;
  readonly previous?: string | null;
  readonly signerOrganisationId?: string;
  readonly signerUserId?: string;
  readonly signedAt?: Date;
  readonly snapshot?: string;
  readonly challengeId?: string;
  /** Changes the sealed documents, with the hashes kept true, to show what the columns must say. */
  readonly editStatement?: (statement: SealedDocument) => void;
  readonly editEnvelope?: (envelope: SealedDocument) => void;
  readonly hmac?: { readonly keyId: string; readonly keyMaterial: Uint8Array };
  /** Columns written instead of the computed ones, to show what the database refuses. */
  readonly tamper?: Partial<typeof grtSignatureEvent.$inferInsert>;
}

export async function buildEvidence(options: EvidenceOptions) {
  const eventId = randomUUID();
  const subjectId = randomUUID();
  const signedAt = options.signedAt ?? new Date();
  const organisationId = options.signerOrganisationId ?? IDS.orgConsultant;
  const userId = options.signerUserId ?? IDS.userReviewer;
  const snapshot = Buffer.from(options.snapshot ?? `snapshot of ${options.recordId}`);
  const hmac = options.hmac ?? { keyId: randomUUID(), keyMaterial: HMAC_KEY };
  const scope = {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    recordType: 'submittal',
    recordId: options.recordId,
  };

  const detail = {
    ...scope,
    id: randomUUID(),
    signatureEventId: eventId,
    ownerOrgId: organisationId,
    snapshot,
    channel: 'web_bff' as const,
    appVersion: '1.0.0',
    clientPlatformClass: 'desktop',
    browserFamily: 'chromium',
    osFamily: 'linux',
    sidHash: sha256Hex(Buffer.from('session')),
    ipTruncated: '203.0.113.0/24',
    ipEncrypted: Buffer.from('sealed-address'),
    installIdHmac: sha256Hex(Buffer.from('install')),
    deviceTime: signedAt,
    geoEncrypted: null,
    signerSnapshotEncrypted: Buffer.from('sealed-name'),
    columnsHmacKeyId: hmac.keyId,
  };
  const statement = buildStatement({
    kind: 'signature',
    tenantId: scope.tenantId,
    projectId: scope.projectId,
    context: { workflowInstanceId: null, stepId: null, cycle: null, outcome: null },
    subject: {
      recordType: scope.recordType,
      recordId: scope.recordId,
      ref: 'SUB-0012',
      version: { scheme: 'rowVersion', value: 1 },
      snapshotSchemaVersion: 1,
      snapshotSha256: sha256Hex(snapshot),
      attachments: [],
    },
    signer: {
      userId,
      idpIssuer: 'https://idp.example.test/realms/pm',
      idpSub: 'subject-0001',
      organisationId,
      roleKey: 'resident_engineer',
      actingForUserId: null,
      snapshotHmac: hmacSha256Hex(hmac.keyMaterial, Buffer.from('name')),
    },
    intent: { code: 'approve_record', localeShown: 'en' },
    mark: { kind: 'none', sha256: null },
    signedAt: signedAt.toISOString(),
  });
  const columnsHmac = Object.fromEntries(
    Object.entries(storedColumnBytes(detail)).map(([name, bytes]) => [
      name,
      bytes === null ? null : hmacSha256Hex(hmac.keyMaterial, bytes),
    ]),
  );
  const stepUpEventId = randomUUID();
  const sealedStatement = structuredClone(statement) as unknown as SealedDocument;
  options.editStatement?.(sealedStatement);
  const statementBytes = Buffer.from(canonicalBytes(sealedStatement));
  const envelope = buildEnvelope({
    statementSha256: sha256Hex(statementBytes),
    auth: {
      authTime: signedAt.toISOString(),
      acr: 'pm-mfa',
      issuerClass: 'platform',
      stepupRef: stepUpEventId,
    },
    channelSha256: hashChannelFields(channelFieldsOf(detail)),
    columnsHmac: columnsHmac as Parameters<typeof buildEnvelope>[0]['columnsHmac'],
    prevEvidenceSha256: options.previous ?? null,
    keyId: options.key.kid,
  });
  const sealed = await sealEnvelope(options.key.port, envelope);
  const sealedEnvelope = structuredClone(envelope) as unknown as SealedDocument;
  options.editEnvelope?.(sealedEnvelope);
  const envelopeBytes = Buffer.from(canonicalBytes(sealedEnvelope));

  const subject = {
    ...scope,
    id: subjectId,
    recordVersion: 1,
    snapshotSchemaVersion: 1,
    snapshotSha256: sha256Hex(snapshot),
    attachmentManifest: [],
  };
  const event: typeof grtSignatureEvent.$inferInsert = {
    ...scope,
    id: eventId,
    kind: 'signature',
    level: 'basic',
    subjectId,
    signerUserId: userId,
    signerOrganisationId: organisationId,
    roleKey: 'resident_engineer',
    intentCode: statement.intent.code,
    intentVersion: statement.intent.version,
    statement: statementBytes,
    statementSha256: sha256Hex(statementBytes),
    envelope: envelopeBytes,
    signedAt,
    authTime: signedAt,
    acr: 'pm-mfa',
    stepUpEventId,
    markKind: 'none',
    previousEvidenceSha256: options.previous ?? null,
    evidenceSha256: sha256Hex(envelopeBytes),
    sealKid: options.key.kid,
    sealSignature: Buffer.from(sealed.sealSignature),
    challengeId: options.challengeId ?? randomUUID(),
    ...options.tamper,
  };
  return { eventId, subjectId, evidenceSha256: event.evidenceSha256, subject, event, detail };
}

export type Evidence = Awaited<ReturnType<typeof buildEvidence>>;

/** Writes one signature as the commit will: subject, event and private detail together. */
export async function storeEvidence(tx: TenantTransaction, evidence: Evidence): Promise<void> {
  await tx.insert(grtSignedSubject).values(evidence.subject);
  await tx.insert(grtSignatureEvent).values(evidence.event);
  await tx.insert(prvSignatureDetail).values(evidence.detail);
}
