import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  assistantModelEnvShape,
  checkAssistantModelEnv,
  toAssistantModel,
} from './assistant-model-config.js';

const schema = z.object(assistantModelEnvShape).superRefine(checkAssistantModelEnv);

const FULL = {
  AI_PROCESSING_PROFILE: 'consented_global',
  AI_MODEL_ID: 'model-under-test',
  AI_MODEL_API_KEY: 'test-key-not-real',
  AI_MODEL_INPUT_PRICE: '2000000',
  AI_MODEL_OUTPUT_PRICE: '10000000',
};

const configOf = (env: object) => toAssistantModel(schema.parse(env));

describe('the outside model', () => {
  it('is none when nothing is set', () => {
    expect(configOf({})).toBeNull();
    expect(configOf({ AI_MODEL_ID: '' })).toBeNull();
  });

  it('is configured when everything is set and processing outside is accepted', () => {
    expect(configOf(FULL)).toEqual({
      modelId: 'model-under-test',
      apiKey: 'test-key-not-real',
      pricing: { input: 2_000_000, output: 10_000_000 },
    });
  });

  it('is none for an installation that keeps its records in the country, which is the default', () => {
    expect(configOf({ ...FULL, AI_PROCESSING_PROFILE: 'uae_only' })).toBeNull();
    expect(configOf({ ...FULL, AI_PROCESSING_PROFILE: undefined })).toBeNull();
  });

  it.each(['AI_MODEL_ID', 'AI_MODEL_API_KEY', 'AI_MODEL_INPUT_PRICE', 'AI_MODEL_OUTPUT_PRICE'])(
    'refuses to start without %s when the others are set',
    (key) => {
      const result = schema.safeParse({ ...FULL, [key]: '' });

      expect(result.error?.issues.map((issue) => issue.path[0])).toContain(key);
    },
  );

  it('refuses a price of nothing, which would never use up a budget', () => {
    expect(schema.safeParse({ ...FULL, AI_MODEL_INPUT_PRICE: '0' }).success).toBe(false);
  });
});
