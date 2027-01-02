/** The one way an outside model is built: always behind the removal of personal data. */
import type { AssistantModelConfig } from '../../../config/assistant-model-config.js';
import type { AssistantModelPort } from './model.port.js';
import { providerModel } from './provider-model.adapter.js';
import { withoutPersonalData } from './without-personal-data.js';

export function modelFromConfig(
  config: AssistantModelConfig | null,
  transport?: Parameters<typeof providerModel>[1],
): AssistantModelPort | null {
  return config === null ? null : withoutPersonalData(providerModel(config, transport));
}
