import { randomBytes } from 'node:crypto';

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
