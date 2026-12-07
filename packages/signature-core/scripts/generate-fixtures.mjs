// Generates the committed fixtures under ../fixtures from the BUILT package (run `pnpm build` first).
//
//   node scripts/generate-fixtures.mjs intents   append lock entries for new intent texts
//   node scripts/generate-fixtures.mjs golden    write the golden vectors (refuses to overwrite)
//
// The intent lock is append-only: an existing (code, version) whose text hash changed is an
// error, because a text edit needs a version bump. The golden vectors are written once with a
// throwaway ES256 key whose private half is discarded; a later byte change must fail the tests,
// so regenerating them is a deliberate, reviewed act (delete the file first).
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

import {
  INTENT_TEXTS,
  buildEnvelope,
  buildStatement,
  canonicalBytes,
  canonicalize,
  ecPublicJwkSchema,
  evidenceDigest,
  hashChannelFields,
  hashEnvelope,
  hashStatement,
  sealMessage,
  sha256Hex,
  toBase64Url,
  toHex,
} from '../dist/index.js';

const fixtures = new URL('../fixtures/', import.meta.url);
const label = (text) => sha256Hex(new TextEncoder().encode(text));

function generateIntentLock() {
  const path = new URL('intent-texts.lock.json', fixtures);
  let lock = {};
  try {
    lock = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error; // a first run has no lock yet
  }
  for (const entry of INTENT_TEXTS) {
    const id = `${entry.code}@${entry.version}`;
    const hash = sha256Hex(canonicalBytes({ textEn: entry.textEn, textAr: entry.textAr }));
    if (lock[id] !== undefined && lock[id] !== hash) {
      throw new Error(`${id} changed without a version bump`);
    }
    lock[id] = hash;
  }
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
}

const ids = {
  tenant: '0b0c0d0e-1111-4222-8333-444455556666',
  project: '5f1d0000-aaaa-4bbb-8ccc-111122223333',
  contract: '1c0a0000-aaaa-4bbb-8ccc-444455556666',
  record: '9a2e0000-1111-4222-8333-aaaabbbbcccc',
  document: 'c4d10000-1111-4222-8333-ddddeeeeffff',
  user: 'a1b20000-1111-4222-8333-000011112222',
  organisation: '33aa0000-1111-4222-8333-333344445555',
  workflow: '7e900000-1111-4222-8333-666677778888',
  step: 'd1f30000-1111-4222-8333-999900001111',
  stamp: '5a000000-1111-4222-8333-777788889999',
  stampVersion: '5b000000-1111-4222-8333-777788889999',
};

const signer = {
  userId: ids.user,
  idpIssuer: 'https://idp.example.test/realms/pm',
  idpSub: 'subject-0001',
  organisationId: ids.organisation,
  roleKey: 'consultant_resident_engineer',
  actingForUserId: null,
  snapshotHmac: label('signer-snapshot'),
};

const statementInputs = {
  approvalEnglish: {
    kind: 'signature',
    tenantId: ids.tenant,
    projectId: ids.project,
    context: {
      workflowInstanceId: ids.workflow,
      stepId: ids.step,
      cycle: 1,
      outcome: 'approved_with_comments',
    },
    subject: {
      recordType: 'submittal',
      recordId: ids.record,
      ref: 'SUB-DXB123-0042',
      version: { scheme: 'rowVersion', value: 7 },
      snapshotSchemaVersion: 1,
      snapshotSha256: label('snapshot-bytes'),
      attachments: [
        { documentVersionId: ids.document, sha256: label('file-bytes'), role: 'submittal_file' },
      ],
    },
    signer,
    intent: { code: 'approve_record', localeShown: 'en' },
    mark: { kind: 'drawn', sha256: label('mark-png') },
    signedAt: '2026-12-07T14:03:11.482Z',
  },
  contractCertificationArabic: {
    kind: 'signature',
    tenantId: ids.tenant,
    projectId: ids.project,
    contractId: ids.contract,
    context: { workflowInstanceId: ids.workflow, stepId: ids.step, cycle: 2, outcome: 'certified' },
    subject: {
      recordType: 'ipc',
      recordId: ids.record,
      ref: 'IPC-DXB123-0007',
      version: { scheme: 'rowVersion', value: 3 },
      snapshotSchemaVersion: 1,
      snapshotSha256: label('ipc-snapshot'),
      attachments: [],
    },
    signer: { ...signer, actingForUserId: 'a1b20000-1111-4222-8333-999988887777' },
    intent: { code: 'certify', localeShown: 'ar' },
    mark: { kind: 'none', sha256: null },
    signedAt: '2026-12-07T10:15:00.000Z',
  },
  stampApplication: {
    kind: 'stamp_application',
    tenantId: ids.tenant,
    projectId: ids.project,
    context: { workflowInstanceId: ids.workflow, stepId: ids.step, cycle: 1, outcome: 'approved' },
    subject: {
      documentVersionId: ids.document,
      sourceSha256: label('pdf-bytes'),
      revision: 2,
      reviewStep: 'submission',
    },
    stamp: {
      stampId: ids.stamp,
      stampVersionId: ids.stampVersion,
      imageSha256: label('stamp-png'),
      reviewStep: 'submission',
      documentVersionId: ids.document,
      sourceSha256: label('pdf-bytes'),
    },
    signer,
    intent: { code: 'apply_stamp', localeShown: 'en' },
    mark: { kind: 'none', sha256: null },
    signedAt: '2026-12-07T11:00:00.000Z',
  },
};

function generateGolden() {
  const path = new URL('golden-vectors.json', fixtures);
  if (existsSync(path))
    throw new Error('golden-vectors.json exists; delete it deliberately to regenerate');
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const keyId = 'golden-key-1';
  const vectors = Object.entries(statementInputs).map(([name, statementInput], index) => {
    const statement = buildStatement(statementInput);
    const envelopeInput = {
      statementSha256: hashStatement(statement),
      auth: {
        authTime: '2026-12-07T14:01:00.000Z',
        acr: 'pm-mfa',
        issuerClass: 'platform',
        stepupRef: null,
      },
      channelSha256: hashChannelFields({
        channel: 'web_bff',
        appVersion: '1.0.0',
        clientPlatformClass: 'desktop',
        userAgentClass: { browserFamily: 'chromium', osFamily: 'linux' },
        sidHash: label('sid'),
      }),
      columnsHmac: {
        ipEnc: label('ip'),
        ipTrunc: label('ip-trunc'),
        geoEnc: null,
        signerSnapshotEnc: label('snapshot'),
        installIdHmac: label('install'),
        deviceTime: label('device-time'),
      },
      prevEvidenceSha256: index === 0 ? null : label(`previous-${String(index)}`),
      keyId,
    };
    const envelope = buildEnvelope(envelopeInput);
    const message = sealMessage(evidenceDigest(envelope));
    const signature = sign('sha256', message, { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return {
      name,
      statementInput,
      statement,
      canonicalStatement: canonicalize(statement),
      statementSha256: hashStatement(statement),
      envelopeInput,
      envelope,
      canonicalEnvelope: canonicalize(envelope),
      evidenceSha256: hashEnvelope(envelope),
      sealMessageHex: toHex(message),
      sealSignature: toBase64Url(new Uint8Array(signature)),
    };
  });
  const golden = {
    keyId,
    publicKey: ecPublicJwkSchema.parse(publicKey.export({ format: 'jwk' })),
    vectors,
  };
  // Flag 'wx' fails if the file exists: no check-then-write race, and no silent overwrite.
  writeFileSync(path, `${JSON.stringify(golden, null, 2)}\n`, { flag: 'wx' });
}

const mode = process.argv[2];
if (mode === 'intents') generateIntentLock();
else if (mode === 'golden') generateGolden();
else throw new Error('usage: generate-fixtures.mjs intents|golden');
