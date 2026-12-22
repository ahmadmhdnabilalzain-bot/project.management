import type { PinoLogger } from 'nestjs-pino';
import type { SecretSealer } from '../../platform/crypto/secret-sealer.js';
import { AttendanceDeviceError, DEVICE_ERROR_REASONS } from './attendance-device.errors.js';
import type { AuthRecord } from './attendance-device.repository.js';
import { credentialAad } from './device-credential.js';

/** Opens the sealed secret. An unreadable one is a server fault (wrong key), not the device's. */
export function openDeviceSecret(
  sealer: SecretSealer,
  logger: Pick<PinoLogger, 'error'>,
  record: AuthRecord,
  credential: NonNullable<AuthRecord['credential']>,
): Buffer {
  try {
    return sealer.open(
      { keyId: credential.sealingKeyId, bytes: credential.sealedSecret },
      credentialAad(record.tenantId, record.projectId, record.deviceId, credential.id),
    );
  } catch (error) {
    logger.error({ deviceId: record.deviceId, err: error }, 'device secret cannot be opened');
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.sealingUnavailable,
      'Device secrets cannot be read right now.',
      { cause: error },
    );
  }
}
