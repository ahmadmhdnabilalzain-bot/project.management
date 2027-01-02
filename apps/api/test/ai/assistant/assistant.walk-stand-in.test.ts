/** The walk's stand-in speaks the provider's wire format, as the real adapter reads it. */
import { describe, expect, it, vi } from 'vitest';
import { providerModel } from '../../../src/modules/assistant/model/provider-model.adapter.js';
import type { ModelRequest } from '../../../src/modules/assistant/model/model.port.js';

interface StandIn {
  readonly STAND_IN_KEY: string;
  readonly standInFetch: (forward: typeof fetch, log: (line: string) => void) => typeof fetch;
  readonly installStandIn: (
    env: Record<string, string>,
    target: { fetch: typeof fetch },
    log: (line: string) => void,
  ) => void;
}

const path = new URL('../../../../../infra/story/assistant/stand-in.mjs', import.meta.url);
const standIn = (await import(path.href)) as StandIn;

const forward = vi.fn<typeof fetch>(() => Promise.resolve(new Response('forwarded')));
const lines: string[] = [];
const model = providerModel(
  { apiKey: standIn.STAND_IN_KEY, modelId: 'stand-in', pricing: { input: 1, output: 1 } },
  { fetch: standIn.standInFetch(forward, (line) => lines.push(line)), maxRetries: 0 },
);

const ask = (messages: ModelRequest['messages'], tools = ['list_rfis']) =>
  model.complete({
    system: 'system text',
    messages,
    tools: tools.map((name) => ({ name, description: name, inputSchema: { type: 'object' } })),
    toolChoice: 'auto',
    maxOutputTokens: 100,
    personNames: [],
    signal: new AbortController().signal,
  });

describe('the stand-in of the walk', () => {
  it('asks for the tool the question names, in either language', async () => {
    for (const text of ['Which RFIs are open?', 'ما هي الاستفسارات المفتوحة؟']) {
      const reply = await ask([{ role: 'user', text }]);
      expect(reply.stop).toBe('tool_use');
      expect(reply.toolCalls.map((call) => call.name)).toEqual(['list_rfis']);
    }
  });

  it('cites every record the tool returned', async () => {
    const records = [{ recordType: 'rfi', recordId: 'one' }];
    const first = await ask([{ role: 'user', text: 'rfi' }]);
    const reply = await ask([
      { role: 'user', text: 'rfi' },
      { role: 'assistant', text: '', toolCalls: first.toolCalls, replay: first.replay },
      {
        role: 'tool',
        results: [{ callId: first.toolCalls[0]?.id ?? '', content: JSON.stringify({ records }) }],
      },
    ]);
    expect(reply).toMatchObject({ stop: 'end', text: '[[rec:rfi:one]]' });
  });

  it('declines a tool that is not offered, and records what was sent', async () => {
    const reply = await ask([{ role: 'user', text: 'Any blockers?' }]);
    expect(reply.text).toBe('[[decline:not_available]]');
    expect(lines.at(-1)).toMatch(/^ASSISTANT-STAND-IN .*Any blockers\?/);
    expect(forward).not.toHaveBeenCalled();
  });

  it('refuses to load where a real key or another profile is set', () => {
    const target = { fetch: forward };
    const install = (env: Record<string, string>) => () => {
      standIn.installStandIn(env, target, () => undefined);
    };
    expect(install({ DEPLOYMENT_PROFILE: 'demo', AI_MODEL_API_KEY: 'other' })).toThrow();
    expect(
      install({ DEPLOYMENT_PROFILE: 'production', AI_MODEL_API_KEY: standIn.STAND_IN_KEY }),
    ).toThrow();
    expect(target.fetch).toBe(forward);
  });
});
