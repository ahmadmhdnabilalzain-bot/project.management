import type { Provider } from '@nestjs/common';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import {
  AesGcmSecretSealer,
  SECRET_SEALER,
  type SecretSealer,
  UnconfiguredSecretSealer,
} from '../../platform/crypto/secret-sealer.js';

/** Opens device secrets, shared by the module and its switched-off stand-in. */
export const attendanceSecretSealer: Provider = {
  provide: SECRET_SEALER,
  inject: [APP_CONFIG],
  useFactory: (config: AppConfig): SecretSealer =>
    config.attendance.sealingKey === null
      ? new UnconfiguredSecretSealer()
      : new AesGcmSecretSealer(
          new Map([
            [
              config.attendance.sealingKey.id,
              Buffer.from(config.attendance.sealingKey.material, 'base64'),
            ],
          ]),
          config.attendance.sealingKey.id,
        ),
};
