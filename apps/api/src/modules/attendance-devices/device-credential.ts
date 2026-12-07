import { randomBytes } from 'node:crypto';

/**
 * The credential identity a device presents: `pmd1.<tenantId>.<projectId>.<deviceId>` (lower-case
 * UUIDs, each validated before use).
 *
 * Why tenant and project are in it: every attendance table is a WSH table under forced row-level
 * security (tenant AND project), so the verifier needs both to read the device with. They only
 * choose the scope `Database.withScope` opens. They are a claim, not proof: the device and its
 * credential are then read under RLS as normal (a wrong claim finds nothing) and trust comes from
 * the HMAC, which only the holder of the device secret can produce.
 */
const UUID_PART = '([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})';
const KEY_ID_PATTERN = new RegExp(`^pmd1\\.${UUID_PART}\\.${UUID_PART}\\.${UUID_PART}$`);

export interface ParsedDeviceKeyId {
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
}

export function formatDeviceKeyId(tenantId: string, projectId: string, deviceId: string): string {
  return `pmd1.${tenantId.toLowerCase()}.${projectId.toLowerCase()}.${deviceId.toLowerCase()}`;
}

export function parseDeviceKeyId(value: string): ParsedDeviceKeyId | null {
  const match = KEY_ID_PATTERN.exec(value);
  const [, tenantId, projectId, deviceId] = match ?? [];
  return tenantId === undefined || projectId === undefined || deviceId === undefined
    ? null
    : { tenantId, projectId, deviceId };
}

export const DEVICE_SECRET_BYTES = 32;

/** A new device secret: 32 bytes from the CSPRNG. Shown once to the enroller, then only sealed. */
export function generateDeviceSecret(random: (size: number) => Buffer = randomBytes): Buffer {
  return random(DEVICE_SECRET_BYTES);
}

/** Wire form of the secret the enroller copies to the device: base64url, no padding. */
export function encodeDeviceSecret(secret: Uint8Array): string {
  return Buffer.from(secret).toString('base64url');
}

/** Binds a sealed secret to its row, so a copied ciphertext does not open under another device. */
export function credentialAad(
  tenantId: string,
  projectId: string,
  deviceId: string,
  credentialId: string,
): string {
  return `attendance-device-credential:v1:${tenantId}:${projectId}:${deviceId}:${credentialId}`;
}
