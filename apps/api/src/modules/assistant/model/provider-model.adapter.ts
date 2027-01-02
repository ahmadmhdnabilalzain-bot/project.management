/**
 * The adapter to the provider's API (ADR-0008 D1), and the only file that imports its library.
 * It is never used bare: `model-from-config.ts` puts the removal of personal data in front of it.
 */
import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk';
import {
  type AssistantModelPort,
  type ModelMessage,
  type ModelPricing,
  type ModelReply,
  ModelUnavailableError,
} from './model.port.js';

export interface ProviderSettings {
  readonly apiKey: string;
  readonly modelId: string;
  readonly pricing: ModelPricing;
}

const STOPS: Partial<Record<Anthropic.StopReason, ModelReply['stop']>> = {
  end_turn: 'end',
  stop_sequence: 'end',
  tool_use: 'tool_use',
  max_tokens: 'max_tokens',
  refusal: 'refusal',
};

function toParam(message: ModelMessage): Anthropic.MessageParam {
  if (message.role === 'user') return { role: 'user', content: message.text };
  if (message.role === 'tool') {
    return {
      role: 'user',
      content: message.results.map(({ callId, content }) => ({
        type: 'tool_result',
        tool_use_id: callId,
        content,
      })),
    };
  }
  // A reply with tool calls goes back as it came: the provider checks that it was not edited.
  return {
    role: 'assistant',
    content: (message.replay as Anthropic.ContentBlockParam[] | undefined) ?? message.text,
  };
}

function toReply({ content, stop_reason, usage }: Anthropic.Message): ModelReply {
  const stop = stop_reason === null ? undefined : STOPS[stop_reason];
  if (stop === undefined) {
    throw new ModelUnavailableError('invalid_output', undefined, `stop ${String(stop_reason)}`);
  }
  return {
    text: content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(''),
    toolCalls:
      stop === 'tool_use'
        ? content.flatMap((block) =>
            block.type === 'tool_use'
              ? [{ id: block.id, name: block.name, args: block.input }]
              : [],
          )
        : [],
    usage: { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens },
    stop,
    replay: content,
  };
}

/**
 * Only codes and ids. The provider's own message can quote what was sent, and the library's error
 * carries the request, so neither goes any further.
 */
function wrapped(error: unknown, signal: AbortSignal): ModelUnavailableError {
  if (error instanceof ModelUnavailableError) return error;
  if (signal.aborted || error instanceof Anthropic.APIConnectionTimeoutError) {
    return new ModelUnavailableError('timeout');
  }
  const detail =
    error instanceof Anthropic.APIError && error.status !== undefined
      ? `status ${String(error.status)}, ${error.type ?? 'unknown'}, request ${error.requestID ?? 'none'}`
      : error instanceof Error
        ? error.constructor.name
        : 'unknown';
  return new ModelUnavailableError('provider_error', undefined, detail);
}

/** The library sends a call again by itself, and says so on the request. */
const counting =
  (fetch: NonNullable<ClientOptions['fetch']>, onRetry: () => void) =>
  (...[url, init]: Parameters<typeof fetch>): ReturnType<typeof fetch> => {
    const retry = new Headers(init?.headers).get('x-stainless-retry-count');
    if (retry !== null && retry !== '0') onRetry();
    return fetch(url, init);
  };

export function providerModel(
  { apiKey, modelId, pricing }: ProviderSettings,
  transport: Pick<ClientOptions, 'fetch' | 'maxRetries'> = { maxRetries: 1 },
): AssistantModelPort {
  const client = new Anthropic({
    ...transport,
    apiKey,
    // Nothing is taken from the machine's environment, and the library logs nothing: its debug
    // log would hold the whole conversation.
    authToken: null,
    baseURL: 'https://api.anthropic.com',
    logLevel: 'off',
  });
  return {
    modelId,
    pricing,
    complete: async (request) => {
      const { system, messages, tools, toolChoice, maxOutputTokens, signal, onRetry } = request;
      const sender = onRetry
        ? client.withOptions({ fetch: counting(transport.fetch ?? globalThis.fetch, onRetry) })
        : client;
      try {
        const reply = await sender.messages.create(
          {
            model: modelId,
            max_tokens: maxOutputTokens,
            system,
            messages: messages.map(toParam),
            tools: tools.map(({ name, description, inputSchema }) => ({
              name,
              description,
              input_schema: inputSchema as Anthropic.Tool.InputSchema,
            })),
            tool_choice: { type: toolChoice },
          },
          { signal },
        );
        return toReply(reply);
      } catch (error) {
        throw wrapped(error, signal);
      }
    },
  };
}
