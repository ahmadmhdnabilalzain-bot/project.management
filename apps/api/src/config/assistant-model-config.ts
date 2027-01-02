/**
 * The outside model of the assistant (ADR-0008 A1 D3, A2). Nothing is sent anywhere unless the
 * installation names the model, gives its price and key, and accepts processing outside the UAE.
 */
import { z } from 'zod';

const optionalText = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

/** Micro-US-dollars per million tokens. Zero is refused: the budget would never run out. */
const optionalPrice = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.coerce.number().int().positive().optional(),
);

export const assistantModelEnvShape = {
  /**
   * `uae_only` keeps every record in the country, and no route to a model inside it is known, so
   * no outside model is asked. `consented_global` is the client's written acceptance.
   */
  AI_PROCESSING_PROFILE: z.enum(['uae_only', 'consented_global']).default('uae_only'),
  AI_MODEL_ID: optionalText,
  AI_MODEL_API_KEY: optionalText,
  AI_MODEL_INPUT_PRICE: optionalPrice,
  AI_MODEL_OUTPUT_PRICE: optionalPrice,
};

type Env = z.infer<z.ZodObject<typeof assistantModelEnvShape>>;

const REQUIRED_TOGETHER = [
  'AI_MODEL_ID',
  'AI_MODEL_API_KEY',
  'AI_MODEL_INPUT_PRICE',
  'AI_MODEL_OUTPUT_PRICE',
] as const;

export interface AssistantModelConfig {
  readonly modelId: string;
  readonly apiKey: string;
  readonly pricing: { readonly input: number; readonly output: number };
}

/** All four or none: half a set is a mistake, said at start-up and not at the first question. */
export function checkAssistantModelEnv(env: Env, context: z.RefinementCtx): void {
  if (REQUIRED_TOGETHER.every((key) => env[key] === undefined)) return;
  for (const key of REQUIRED_TOGETHER) {
    if (env[key] === undefined) {
      context.addIssue({
        code: 'custom',
        path: [key],
        message: 'is required: set the AI_MODEL_* variables together',
      });
    }
  }
}

export function toAssistantModel(env: Env): AssistantModelConfig | null {
  const { AI_MODEL_ID: modelId, AI_MODEL_API_KEY: apiKey } = env;
  const { AI_MODEL_INPUT_PRICE: input, AI_MODEL_OUTPUT_PRICE: output } = env;
  if (env.AI_PROCESSING_PROFILE !== 'consented_global') return null;
  if (modelId === undefined || apiKey === undefined) return null;
  if (input === undefined || output === undefined) return null;
  return { modelId, apiKey, pricing: { input, output } };
}
