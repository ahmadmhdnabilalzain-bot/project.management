import type { AppConfig } from '../../config/index.js';

type SealingKey = NonNullable<AppConfig['attendance']['sealingKey']>;

/**
 * The gates run in the demo and nowhere else (AD-14, AM-15), and need the key that seals a
 * device's secret. Null means: refuse to start.
 */
export const simulatorSealingKey = (
  config: Pick<AppConfig, 'deploymentProfile' | 'attendance'>,
): SealingKey | null => (config.deploymentProfile === 'demo' ? config.attendance.sealingKey : null);
