import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelUnavailableError, type ModelRequest } from './model.port.js';
import { providerModel } from './provider-model.adapter.js';

const KEY = 'test-key-not-real';
const SETTINGS = {
  apiKey: KEY,
  modelId: 'model-under-test',
  pricing: { input: 1, output: 2 },
};

const REQUEST: ModelRequest = {
  system: 'rules',
  messages: [{ role: 'user', text: 'private question' }],
  tools: [{ name: 't', description: 'd', inputSchema: { type: 'object', properties: {} } }],
  toolChoice: 'auto',
  maxOutputTokens: 100,
  signal: new AbortController().signal,
  personNames: [],
};

const USAGE = { input_tokens: 11, output_tokens: 7 };
const TOOL_USE = { type: 'tool_use', id: 'c1', name: 't', input: { a: 1 } };

/** The SDK is real; only the wire is not. */
function wire(status: number, body: unknown) {
  const sent: { url: string; body: Record<string, unknown>; key: string | null }[] = [];
  const fetch = (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    sent.push({
      url: url instanceof Request ? url.url : url.toString(),
      body: JSON.parse(init?.body as string) as Record<string, unknown>,
      key: new Headers(init?.headers).get('authorization'),
    });
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', 'request-id': 'req_1' },
      }),
    );
  };
  return { sent, model: providerModel(SETTINGS, { fetch, maxRetries: 0 }) };
}

const message = (content: unknown[], stop: string) => ({
  id: 'm',
  type: 'message',
  role: 'assistant',
  model: 'model-under-test',
  content,
  stop_reason: stop,
  usage: USAGE,
});

const text = (value: string) => ({ type: 'text', text: value });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('providerModel', () => {
  it('sends the rules, the tools and the choice to the fixed address with its own key', async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://elsewhere.invalid');
    const { sent, model } = wire(200, message([text('hello')], 'end_turn'));

    const reply = await model.complete(REQUEST);

    expect(sent[0]).toEqual({
      url: 'https://api.anthropic.com/v1/messages',
      key: `Bearer ${KEY}`,
      body: {
        model: 'model-under-test',
        max_tokens: 100,
        system: 'rules',
        messages: [{ role: 'user', content: 'private question' }],
        tools: [{ name: 't', description: 'd', input_schema: { type: 'object', properties: {} } }],
        tool_choice: { type: 'auto' },
      },
    });
    expect(reply).toMatchObject({
      text: 'hello',
      toolCalls: [],
      stop: 'end',
      usage: { inputTokens: 11, outputTokens: 7 },
    });
  });

  it('gives the tool calls, and sends the reply back exactly as it came', async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'sig' };
    const content = [thinking, text('looking'), TOOL_USE];
    const first = wire(200, message(content, 'tool_use'));
    const reply = await first.model.complete(REQUEST);

    expect(reply.toolCalls).toEqual([{ id: 'c1', name: 't', args: { a: 1 } }]);
    const second = wire(200, message([text('done')], 'end_turn'));
    await second.model.complete({
      ...REQUEST,
      messages: [
        ...REQUEST.messages,
        { role: 'assistant', text: reply.text, toolCalls: reply.toolCalls, replay: reply.replay },
        { role: 'tool', results: [{ callId: 'c1', content: '{}' }] },
      ],
    });

    expect(second.sent[0]?.body['messages']).toEqual([
      { role: 'user', content: 'private question' },
      { role: 'assistant', content },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '{}' }] },
    ]);
  });

  it('sends an earlier answer of the conversation as plain text', async () => {
    const { sent, model } = wire(200, message([text('ok')], 'end_turn'));

    await model.complete({
      ...REQUEST,
      messages: [
        { role: 'user', text: 'a' },
        { role: 'assistant', text: 'b', toolCalls: [] },
        { role: 'user', text: 'c' },
      ],
    });

    expect(sent[0]?.body['messages']).toEqual([
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
    ]);
  });

  it.each(['max_tokens', 'refusal'] as const)('runs no tool when it stops at %s', async (stop) => {
    const { model } = wire(200, message([TOOL_USE], stop));

    await expect(model.complete(REQUEST)).resolves.toMatchObject({ stop, toolCalls: [] });
  });

  it('treats a stop it does not know how to continue as no answer', async () => {
    const { model } = wire(200, message([text('half')], 'pause_turn'));

    await expect(model.complete(REQUEST)).rejects.toMatchObject({ reason: 'invalid_output' });
  });

  it('wraps a refusal of the provider without the question, the key or its words', async () => {
    const { model } = wire(400, {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'echo: private question' },
    });

    const error = await model.complete(REQUEST).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ModelUnavailableError);
    const { message: said, cause, reason } = error as ModelUnavailableError;
    expect(reason).toBe('provider_error');
    expect(said).toContain('status 400, invalid_request_error, request req_1');
    expect(cause).toBeUndefined();
    expect(said).not.toMatch(/private question|test-key/);
  });

  it('logs nothing of the conversation, whatever the machine asks the library to log', async () => {
    vi.stubEnv('ANTHROPIC_LOG', 'debug');
    const written = (['debug', 'info', 'warn', 'error', 'log'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const { model } = wire(200, message([text('ok')], 'end_turn'));

    await model.complete(REQUEST);

    expect(written.flatMap((spy) => spy.mock.calls)).toEqual([]);
    for (const spy of written) spy.mockRestore();
  });

  it('tells the turn when it sends a call a second time', async () => {
    let attempts = 0;
    const fetch = (): Promise<Response> => {
      attempts += 1;
      return Promise.resolve(
        new Response(
          JSON.stringify(
            attempts === 1
              ? { type: 'error', error: { type: 'overloaded_error', message: 'busy' } }
              : message([text('ok')], 'end_turn'),
          ),
          {
            status: attempts === 1 ? 529 : 200,
            headers: { 'content-type': 'application/json', 'retry-after-ms': '1' },
          },
        ),
      );
    };
    const onRetry = vi.fn();

    await providerModel(SETTINGS, { fetch, maxRetries: 1 }).complete({ ...REQUEST, onRetry });

    expect([attempts, onRetry.mock.calls.length]).toEqual([2, 1]);
  });

  it('says timeout when the turn gives up on it', async () => {
    const { model } = wire(200, message([text('late')], 'end_turn'));

    await expect(model.complete({ ...REQUEST, signal: AbortSignal.abort() })).rejects.toMatchObject(
      { reason: 'timeout' },
    );
  });
});
