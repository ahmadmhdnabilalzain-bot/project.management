import { describe, expect, it } from 'vitest';
import { modelFromConfig } from './model-from-config.js';

const CONFIG = {
  apiKey: 'test-key-not-real',
  modelId: 'model-under-test',
  pricing: { input: 1, output: 2 },
};

describe('modelFromConfig', () => {
  it('builds nothing for an installation without a model', () => {
    expect(modelFromConfig(null)).toBeNull();
  });

  it('builds a model that sends no contact detail and no name', async () => {
    const bodies: string[] = [];
    const model = modelFromConfig(CONFIG, {
      maxRetries: 0,
      fetch: (_url, init) => {
        bodies.push(init?.body as string);
        return Promise.resolve(new Response('{}', { status: 400 }));
      },
    });

    await model
      ?.complete({
        system: 'rules',
        messages: [{ role: 'user', text: 'Sara Haddad, sara@example.ae, +971501234567' }],
        tools: [],
        toolChoice: 'auto',
        maxOutputTokens: 10,
        signal: new AbortController().signal,
        personNames: ['Sara Haddad'],
      })
      .catch(() => undefined);

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toMatch(/Haddad|example\.ae|971501234567/);
  });
});
