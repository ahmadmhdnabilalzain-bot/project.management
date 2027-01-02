import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PROBLEM_CODES } from '@pm/contracts';
import { z } from 'zod';
import { formatDeviceKeyId } from '../attendance-devices/device-credential.js';
import {
  DEVICE_HEADERS,
  computeSignature,
  signingStringForDigest,
} from '../attendance-devices/ingest-signature.js';
import { type IngestResponse, ingestResponseSchema } from '../attendance-devices/ingest.schema.js';
import { SIMULATED_DEVICES, type ScriptedBatch } from './scenario.js';

const MS_PER_SECOND = 1_000;
const NONCE_BYTES = 18;
const ACCEPTED = 200;

/** What a device holds after enrolment. */
export interface DeviceKey {
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
  readonly secret: Uint8Array;
}

/** The two routes of a device. Only a revoked one may use the quarantine route (design 06, 3.3). */
export const INGEST_PATHS = {
  ingest: '/api/v1/attendance-ingest',
  quarantine: '/api/v1/attendance-quarantine-ingest',
} as const;
export type IngestRoute = keyof typeof INGEST_PATHS;

export interface IngestRequest {
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** Posts to the real ingest route: `fetch` in the process, `app.inject` in a test. */
export type IngestTransport = (request: IngestRequest) => Promise<{ status: number; body: string }>;

/** The `code` of a problem answer, or undefined when the body is no such answer. */
function problemCode(body: string): string | undefined {
  try {
    const parsed = problemSchema.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data.code : undefined;
  } catch {
    // Not JSON, for example a proxy's error page: the error keeps the body as it came.
    return undefined;
  }
}

const problemSchema = z.object({ code: z.string() });

export class SimulatorIngestError extends Error {
  /** True when the API refused the device because it was revoked. */
  readonly deviceRevoked: boolean;

  constructor(
    readonly status: number,
    readonly step: ScriptedBatch['step'],
    responseBody: string,
  ) {
    super(`The ingest route answered ${String(status)} to the ${step} batch: ${responseBody}`);
    this.name = 'SimulatorIngestError';
    this.deviceRevoked = problemCode(responseBody) === PROBLEM_CODES.deviceRevoked;
  }
}

/** One batch as the device would send it: its own clock, its own signature. */
export function buildIngestRequest(
  key: DeviceKey,
  batch: ScriptedBatch,
  workerRefs: readonly string[],
  now: Date,
  route: IngestRoute = 'ingest',
): IngestRequest {
  const { verificationMethod } = SIMULATED_DEVICES[batch.device];
  const body = JSON.stringify({
    batchId: randomUUID(),
    sentAtDeviceTime: new Date(now.getTime() + batch.clockOffsetMs).toISOString(),
    events: batch.events.map((event) => ({
      deviceSeq: event.deviceSeq,
      workerRef: workerRefs[event.worker],
      deviceTime: event.deviceTime.toISOString(),
      direction: event.direction,
      verificationMethod,
    })),
  });
  // The request is signed with the true time; only what the events say is skewed.
  const parts = {
    keyId: formatDeviceKeyId(key.tenantId, key.projectId, key.deviceId),
    timestamp: Math.floor(now.getTime() / MS_PER_SECOND),
    nonce: randomBytes(NONCE_BYTES).toString('base64url'),
  };
  const digest = createHash('sha256').update(body).digest('hex');
  const signature = computeSignature(key.secret, signingStringForDigest(parts, digest));
  return {
    path: INGEST_PATHS[route],
    headers: {
      'content-type': 'application/json',
      [DEVICE_HEADERS.keyId]: parts.keyId,
      [DEVICE_HEADERS.timestamp]: String(parts.timestamp),
      [DEVICE_HEADERS.nonce]: parts.nonce,
      [DEVICE_HEADERS.signature]: signature.toString('base64url'),
    },
    body,
  };
}

export async function sendBatch(
  transport: IngestTransport,
  request: IngestRequest,
  step: ScriptedBatch['step'],
): Promise<IngestResponse> {
  const response = await transport(request);
  if (response.status !== ACCEPTED) {
    throw new SimulatorIngestError(response.status, step, response.body);
  }
  return ingestResponseSchema.parse(JSON.parse(response.body));
}
