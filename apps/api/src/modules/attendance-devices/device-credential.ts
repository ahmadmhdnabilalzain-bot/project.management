import { randomBytes } from 'node:crypto';

/**
 * The credential identity a device presents: `pmd1.<tenantId>.<deviceId>` (lower-case UUIDs).
 *
 * Why the tenant is in it: every table is under forced row-level security (R10 allows no tenantless
 * lookup), so the verifier needs a tenant to read the device with. The tenant in the key id only
 * chooses the scope of that read. It is a claim, not proof: trust comes from the HMAC, which only
 * the holder of the device secret can produce, and the server then uses the tenant of the device
 * record it found (ADR-0010 D1: never the request).
 */
const KEY_ID_PATTERN =
  /^pmd1\.([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;

export interface ParsedDeviceKeyId {
  readonly tenantId: string;
  readonly deviceId: string;
}

export function formatDeviceKeyId(tenantId: string, deviceId: string): string {
  return `pmd1.${tenantId.toLowerCase()}.${deviceId.toLowerCase()}`;
}

export function parseDeviceKeyId(value: string): ParsedDeviceKeyId | null {
  const match = KEY_ID_PATTERN.exec(value);
  if (match === null) {
    return null;
  }
  const [, tenantId, deviceId] = match;
  return tenantId === undefined || deviceId === undefined ? null : { tenantId, deviceId };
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
