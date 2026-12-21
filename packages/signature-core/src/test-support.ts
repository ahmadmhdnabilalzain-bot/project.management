import { createPrivateKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

import { buildEnvelope, hashChannelFields, type Envelope } from './envelope.js';
import { hmacSha256Hex, sha256Hex } from './hash.js';
import { sealEnvelope, ecPublicJwkSchema, type EcPublicJwk, type SealKeyPort } from './seal.js';
import {
  buildStatement,
  hashStatement,
  type SignatureStatementInput,
  type StampStatementInput,
  type Statement,
  type StatementInput,
} from './statement.js';
import { verifySignature } from './verify.js';
import type { FindingCode, VerifyInput } from './verify-types.js';

/** Fixtures shared by the tests. Not part of the published build. */

export const IDS = {
  tenant: '0b0c0d0e-1111-4222-8333-444455556666',
  project: '5f1d0000-aaaa-4bbb-8ccc-111122223333',
  record: '9a2e0000-1111-4222-8333-aaaabbbbcccc',
  document: 'c4d10000-1111-4222-8333-ddddeeeeffff',
  user: 'a1b20000-1111-4222-8333-000011112222',
  organisation: '33aa0000-1111-4222-8333-333344445555',
  workflow: '7e900000-1111-4222-8333-666677778888',
  step: 'd1f30000-1111-4222-8333-999900001111',
} as const;

export const KEY_ID = 'seal-test-1';

export class MemoryKeyPort implements SealKeyPort {
  readonly #keys = new Map<string, KeyObject>();
  readonly #publicKeys = new Map<string, EcPublicJwk>();

  addKey(keyId: string): EcPublicJwk {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.#keys.set(keyId, createPrivateKey(privateKey.export({ format: 'pem', type: 'pkcs8' })));
    const jwk = ecPublicJwkSchema.parse(publicKey.export({ format: 'jwk' }));
    this.#publicKeys.set(keyId, jwk);
    return jwk;
  }

  sign(keyId: string, message: Uint8Array): Promise<Uint8Array> {
    const key = this.#keys.get(keyId);
    if (key === undefined) return Promise.reject(new Error(`unknown test key ${keyId}`));
    return Promise.resolve(
      new Uint8Array(sign('sha256', message, { key, dsaEncoding: 'ieee-p1363' })),
    );
  }

  publicKey(keyId: string): Promise<EcPublicJwk> {
    const key = this.#publicKeys.get(keyId);
    if (key === undefined) return Promise.reject(new Error(`unknown test key ${keyId}`));
    return Promise.resolve(key);
  }
}

export const HMAC_KEY = new Uint8Array(32).fill(7);

export const COLUMN_BYTES: Record<string, Uint8Array | null> = {
  ipEnc: new TextEncoder().encode('ip-enc'),
  ipTrunc: new TextEncoder().encode('203.0.113.0/24'),
  geoEnc: null,
  signerSnapshotEnc: new TextEncoder().encode('snapshot-enc'),
  installIdHmac: new TextEncoder().encode('install'),
  deviceTime: new TextEncoder().encode('2026-12-07T14:03:09.000Z'),
};

export function sampleStatementInput(): SignatureStatementInput {
  return {
    kind: 'signature',
    tenantId: IDS.tenant,
    projectId: IDS.project,
    context: {
      workflowInstanceId: IDS.workflow,
      stepId: IDS.step,
      cycle: 1,
      outcome: 'approved_with_comments',
    },
    subject: {
      recordType: 'submittal',
      recordId: IDS.record,
      ref: 'SUB-DXB123-0042',
      version: { scheme: 'rowVersion', value: 7 },
      snapshotSchemaVersion: 1,
      snapshotSha256: sha256Hex(new TextEncoder().encode('snapshot-bytes')),
      attachments: [
        {
          documentVersionId: IDS.document,
          sha256: sha256Hex(new TextEncoder().encode('file-bytes')),
          role: 'submittal_file',
        },
      ],
    },
    signer: {
      userId: IDS.user,
      idpIssuer: 'https://idp.example.test/realms/pm',
      idpSub: 'subject-0001',
      organisationId: IDS.organisation,
      roleKey: 'consultant_resident_engineer',
      actingForUserId: null,
      snapshotHmac: sha256Hex(new TextEncoder().encode('signer-snapshot')),
    },
    intent: { code: 'approve_record', localeShown: 'en' },
    mark: { kind: 'drawn', sha256: sha256Hex(new TextEncoder().encode('mark-png')) },
    signedAt: '2026-12-07T14:03:11.482Z',
  };
}

export function sampleStampInput(): StampStatementInput {
  const { tenantId, projectId, context, signer, signedAt } = sampleStatementInput();
  const sourceSha256 = sha256Hex(new TextEncoder().encode('file-bytes'));
  const subject = {
    documentVersionId: IDS.document,
    sourceSha256,
    revision: 2,
    reviewStep: 'submission',
  };
  return {
    kind: 'stamp_application',
    tenantId,
    projectId,
    context,
    signer,
    signedAt,
    subject,
    stamp: {
      stampId: IDS.record,
      stampVersionId: IDS.step,
      imageSha256: sha256Hex(new TextEncoder().encode('stamp-png')),
      reviewStep: subject.reviewStep,
      documentVersionId: subject.documentVersionId,
      sourceSha256,
    },
    intent: { code: 'apply_stamp', localeShown: 'en' },
    mark: { kind: 'none', sha256: null },
  };
}

export interface Fixture {
  readonly input: VerifyInput;
  readonly statement: Statement;
  readonly envelope: Envelope;
  readonly port: MemoryKeyPort;
  readonly publicKey: EcPublicJwk;
}

/** A fully consistent stored signature with every lookup `ok` and passing. */
export interface FixtureOptions {
  readonly acr?: string;
  /** Bytes for the optional geolocation column; null (the default) means it was not captured. */
  readonly geoBytes?: Uint8Array;
  /** Defaults to the record signature of `sampleStatementInput`. */
  readonly statementInput?: StatementInput;
}

export async function makeFixture(
  prev: string | null = null,
  options: FixtureOptions = {},
): Promise<Fixture> {
  const port = new MemoryKeyPort();
  const publicKey = port.addKey(KEY_ID);
  const statement = buildStatement(options.statementInput ?? sampleStatementInput());
  const columnBytes = { ...COLUMN_BYTES, geoEnc: options.geoBytes ?? null };
  const columnsHmac = Object.fromEntries(
    Object.entries(columnBytes).map(([name, bytes]) => [
      name,
      bytes === null ? null : hmacSha256Hex(HMAC_KEY, bytes),
    ]),
  ) as Envelope['columnsHmac'];
  const envelope = buildEnvelope({
    statementSha256: hashStatement(statement),
    auth: {
      authTime: '2026-12-07T14:01:00.000Z',
      acr: options.acr ?? 'pm-mfa',
      issuerClass: 'platform',
      stepupRef: null,
    },
    channelSha256: hashChannelFields({
      channel: 'web_bff',
      appVersion: '1.0.0',
      clientPlatformClass: 'desktop',
      userAgentClass: { browserFamily: 'chromium', osFamily: 'linux' },
      sidHash: sha256Hex(new TextEncoder().encode('sid')),
    }),
    columnsHmac,
    prevEvidenceSha256: prev,
    keyId: KEY_ID,
  });
  const sealed = await sealEnvelope(port, envelope);
  const attachment =
    statement.kind === 'stamp_application'
      ? {
          documentVersionId: statement.subject.documentVersionId,
          sha256: statement.subject.sourceSha256,
        }
      : statement.subject.attachments[0];
  const input: VerifyInput = {
    statement: JSON.parse(JSON.stringify(statement)) as unknown,
    statementSha256: hashStatement(statement),
    envelope: JSON.parse(JSON.stringify(envelope)) as unknown,
    evidenceSha256: sealed.evidenceSha256,
    sealSignature: sealed.sealSignature,
    requirement: { levelMin: 'basic', acrMin: 'pm-password' },
    lifecycle: { revokedAt: null, supersededBySignatureId: null },
    columns: { status: 'ok', value: { hmacKey: HMAC_KEY, storedBytes: columnBytes } },
    key: {
      status: 'ok',
      value: { kid: KEY_ID, publicKey, status: 'active', compromisedAt: null },
    },
    chain: { status: 'ok', value: [] },
    subjectSnapshot: { status: 'ok', value: new TextEncoder().encode('snapshot-bytes') },
    attachments: {
      status: 'ok',
      value: {
        blobSha256:
          attachment === undefined ? {} : { [attachment.documentVersionId]: attachment.sha256 },
        currentDocumentVersionIds: [IDS.document],
      },
    },
    anchor: { status: 'ok', value: 'match' },
    rendition: { status: 'ok', value: null },
    verifiedAt: '2026-12-08T09:00:00.000Z',
  };
  return { input, statement, envelope, port, publicKey };
}

export const codes = (input: VerifyInput): FindingCode[] =>
  verifySignature(input).findings.map((finding) => finding.code);

export function mutateLeaf(value: unknown, path: readonly string[]): unknown {
  if (path.length === 0) return mutateScalar(value);
  const [head = '', ...rest] = path;
  if (Array.isArray(value)) {
    return value.map((item: unknown, index) =>
      String(index) === head ? mutateLeaf(item, rest) : item,
    );
  }
  const record = value as Record<string, unknown>;
  return { ...record, [head]: mutateLeaf(record[head], rest) };
}

function mutateScalar(value: unknown): unknown {
  if (typeof value === 'string')
    return value.startsWith('a') ? `b${value.slice(1)}` : `a${value.slice(1)}`;
  if (typeof value === 'number') return value + 1;
  if (typeof value === 'boolean') return !value;
  return 'changed';
}

export function leafPaths(value: unknown, prefix: readonly string[] = []): string[][] {
  if (value === null || typeof value !== 'object') return [[...prefix]];
  const entries = Array.isArray(value)
    ? value.map((item: unknown, index) => [String(index), item] as const)
    : Object.entries(value);
  return entries.flatMap(([key, child]) => leafPaths(child, [...prefix, key]));
}
