import { ASSISTANT_LIMITS, ASSISTANT_STATEMENT_VERSION } from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  AiGovernmentApprovalRequiredError,
  AiStatementNotAcceptedError,
  AssistantBudgetExhaustedError,
  AssistantNotEnabledError,
} from '../../../src/modules/assistant/assistant.errors.js';
import { FakeModelAdapter } from '../../../src/modules/assistant/model/fake-model.adapter.js';
import {
  type AssistantModelPort,
  type ModelReply,
  type ModelRequest,
  ModelUnavailableError,
} from '../../../src/modules/assistant/model/model.port.js';
import { runTurn, type TurnDependencies } from '../../../src/modules/assistant/turn/turn-runner.js';
import type { GateInput } from '../../../src/modules/assistant/gate.js';
import { AS_OF, context, reading, record, tool } from './support.js';

const TURN = { tenantId: context().tenantId, turnId: 'turn-1', userId: context().userId };
const PRICING = { input: 1_000_000, output: 1_000_000 };

const OPEN: GateInput = {
  sector: 'commercial',
  tenant: { enabled: true, statementVersion: ASSISTANT_STATEMENT_VERSION },
  project: undefined,
};

function deps(model: AssistantModelPort, over: Partial<TurnDependencies> = {}) {
  const budget = {
    reserve: vi.fn(() => Promise.resolve()),
    settle: vi.fn(() => Promise.resolve()),
    release: vi.fn(() => Promise.resolve(true)),
  };
  const onModelError = vi.fn();
  const read = vi.fn(() => Promise.resolve(reading([record('1')])));
  const dependencies: TurnDependencies = {
    model,
    budget,
    gate: () => Promise.resolve(OPEN),
    tools: [tool(read)],
    context: context(),
    onFailure: vi.fn(),
    onModelError,
    personNames: [],
    now: () => AS_OF,
    ...over,
  };
  return { dependencies, budget, onModelError, read };
}

const reply = (over: Partial<ModelReply> = {}): ModelReply => ({
  text: '',
  toolCalls: [],
  usage: { inputTokens: 100, outputTokens: 10 },
  stop: 'end',
  ...over,
});
const scripted = (complete: (request: ModelRequest) => Promise<ModelReply>) => ({
  modelId: 'scripted',
  pricing: PRICING,
  complete,
});
const toolCall = { id: 'c', name: 'list_rfis', args: {} };

describe('one turn', () => {
  it('reads, cites, and books what the model cost', async () => {
    const model = new FakeModelAdapter(
      [{ match: /rfi/i, calls: [{ name: 'list_rfis' }] }],
      PRICING,
    );
    const { dependencies, budget } = deps(model);

    const result = await runTurn(dependencies, TURN, 'Which RFIs are open?');

    expect(result).toMatchObject({ status: 'done', costMicroUsd: 0 });
    expect(JSON.stringify(result)).toContain('RFI-TWR-1');
    expect(budget.release).toHaveBeenCalledWith(TURN);
    expect(budget.settle).not.toHaveBeenCalled();
  });

  it('books a call that was sent twice as two', async () => {
    const { dependencies } = deps(
      scripted((request) => {
        request.onRetry?.();
        return Promise.resolve(reply());
      }),
    );

    const result = await runTurn(dependencies, TURN, 'q');

    expect(result.costMicroUsd).toBe(220);
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 10 });
  });

  it('books a call that was sent twice and never answered as two', async () => {
    const fail = (retried: boolean) =>
      runTurn(
        deps(
          scripted((request) => {
            if (retried) request.onRetry?.();
            return Promise.reject(new ModelUnavailableError('provider_error'));
          }),
        ).dependencies,
        TURN,
        'q',
      );

    const [once, twice] = [await fail(false), await fail(true)];

    expect(twice.costMicroUsd).toBe(2 * once.costMicroUsd);
  });

  it('gives a reply with tool calls back to the adapter as it came', async () => {
    const replay = [{ type: 'thinking', signature: 'sig' }];
    const seen: ModelRequest[] = [];
    const replies = [reply({ toolCalls: [toolCall], stop: 'tool_use', replay }), reply()];
    const { dependencies } = deps(
      scripted((request) => {
        seen.push(request);
        return Promise.resolve(replies.shift() ?? reply());
      }),
    );

    await runTurn(dependencies, TURN, 'q');

    expect(seen[1]?.messages[1]).toMatchObject({ role: 'assistant', replay });
  });

  it('settles the cost of every call', async () => {
    const replies = [reply({ toolCalls: [toolCall], stop: 'tool_use' }), reply()];
    const { dependencies, budget } = deps(
      scripted(() => Promise.resolve(replies.shift() ?? reply())),
    );

    const result = await runTurn(dependencies, TURN, 'q');

    expect(result.costMicroUsd).toBe(220);
    expect(result.usage).toEqual({ inputTokens: 200, outputTokens: 20 });
    expect(budget.settle).toHaveBeenCalledWith(TURN, 220);
    expect(budget.release).not.toHaveBeenCalled();
  });

  it.each([
    ['a government client', { sector: 'government' }, AiGovernmentApprovalRequiredError],
    ['a switched-off project', { project: { enabled: false } }, AssistantNotEnabledError],
    [
      'an unaccepted statement',
      { tenant: { enabled: true, statementVersion: null } },
      AiStatementNotAcceptedError,
    ],
  ] as const)('neither reserves nor calls a model for %s', async (_name, change, error) => {
    const complete = vi.fn(() => Promise.resolve(reply()));
    const { dependencies, budget } = deps(scripted(complete));
    const gate = { ...OPEN, ...change } as GateInput;

    await expect(
      runTurn({ ...dependencies, gate: () => Promise.resolve(gate) }, TURN, 'q'),
    ).rejects.toThrow(error);

    expect(budget.reserve).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it('calls no model when nothing can be reserved', async () => {
    const complete = vi.fn(() => Promise.resolve(reply()));
    const { dependencies, budget } = deps(scripted(complete));
    budget.reserve.mockRejectedValue(new AssistantBudgetExhaustedError());

    await expect(runTurn(dependencies, TURN, 'q')).rejects.toThrow(AssistantBudgetExhaustedError);
    expect(complete).not.toHaveBeenCalled();
    expect(budget.settle).not.toHaveBeenCalled();
    expect(budget.release).not.toHaveBeenCalled();
  });

  it('stops a turn that costs more than was reserved, and books the cost', async () => {
    const usage = { inputTokens: ASSISTANT_LIMITS.reservationMicroUsd + 1, outputTokens: 0 };
    const complete = vi.fn(() =>
      Promise.resolve(reply({ usage, toolCalls: [toolCall], stop: 'tool_use' })),
    );
    const { dependencies, budget, read } = deps(scripted(complete));

    const result = await runTurn(dependencies, TURN, 'q');

    expect(result).toMatchObject({ status: 'unavailable', reason: 'budget' });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
    expect(budget.settle).toHaveBeenCalledWith(TURN, usage.inputTokens);
  });

  it('gives up on a model that never stops calling tools', async () => {
    const complete = vi.fn(() =>
      Promise.resolve(reply({ toolCalls: [toolCall], stop: 'tool_use' })),
    );
    const { dependencies, read } = deps(scripted(complete));

    const result = await runTurn(dependencies, TURN, 'q');

    expect(result).toMatchObject({ status: 'unavailable', reason: 'invalid_output' });
    expect(complete).toHaveBeenCalledTimes(ASSISTANT_LIMITS.toolCallsPerTurn + 1);
    expect(complete).toHaveBeenLastCalledWith(expect.objectContaining({ toolChoice: 'none' }));
    expect(read).toHaveBeenCalledTimes(ASSISTANT_LIMITS.toolCallsPerTurn);
  });

  it('shows nothing of a refusal', async () => {
    const model = scripted(() =>
      Promise.resolve(reply({ text: 'half an answer', stop: 'refusal' })),
    );
    const result = await runTurn(deps(model).dependencies, TURN, 'q');
    expect(result).toMatchObject({ status: 'unavailable', reason: 'refusal' });
    expect(JSON.stringify(result)).not.toContain('half an answer');
  });

  it.each([
    ['one call', { modelCallTimeoutMs: 20 }],
    ['the whole turn', { turnTimeoutMs: 20 }],
  ])('times out %s, even of an adapter that ignores the signal', async (_name, limits) => {
    const model = scripted(() => new Promise<ModelReply>(() => undefined));
    const { dependencies, budget, onModelError } = deps(model, limits);

    const result = await runTurn(dependencies, TURN, 'q');

    expect(result).toMatchObject({ status: 'unavailable', reason: 'timeout' });
    expect(onModelError).toHaveBeenCalledTimes(1);
    // The provider may bill a call it never answered: an estimate is booked.
    expect(result.costMicroUsd).toBeGreaterThan(ASSISTANT_LIMITS.outputTokens);
    expect(budget.settle).toHaveBeenCalledWith(TURN, result.costMicroUsd);
    expect(budget.release).not.toHaveBeenCalled();
  });

  it('reports a provider failure', async () => {
    const failure = new ModelUnavailableError('provider_error');
    const model = scripted(() => Promise.reject(failure));
    const { dependencies, onModelError } = deps(model);

    const result = await runTurn(dependencies, TURN, 'q');

    expect(result).toMatchObject({ status: 'unavailable', reason: 'provider_error' });
    expect(onModelError).toHaveBeenCalledWith(failure);
  });

  it('books the call that was under way when something else breaks', async () => {
    const model = scripted(() => Promise.reject(new TypeError('bug')));
    const { dependencies, budget } = deps(model);

    await expect(runTurn(dependencies, TURN, 'q')).rejects.toThrow('bug');
    expect(budget.settle).toHaveBeenCalledWith(TURN, expect.any(Number));
  });

  it('gives the reservation back when it breaks before any model call', async () => {
    const complete = vi.fn(() => Promise.resolve(reply()));
    const broken = tool(() => Promise.resolve(reading([])), { argsSchema: z.custom<object>() });
    const { dependencies, budget } = deps(scripted(complete), { tools: [broken] });

    await expect(runTurn(dependencies, TURN, 'q')).rejects.toThrow();
    expect(complete).not.toHaveBeenCalled();
    expect(budget.release).toHaveBeenCalledWith(TURN);
  });

  it('never puts the text of a record into the instructions', async () => {
    const requests: ModelRequest[] = [];
    const replies = [reply({ toolCalls: [toolCall], stop: 'tool_use' }), reply()];
    const model = scripted((request) => {
      requests.push(request);
      return Promise.resolve(replies.shift() ?? reply());
    });

    await runTurn(deps(model).dependencies, TURN, 'q');

    expect(requests[1]?.system).toBe(requests[0]?.system);
    expect(requests[1]?.system).not.toContain('Question 1');
    expect(JSON.stringify(requests[1]?.messages.at(-1))).toContain('Question 1');
    expect(requests[1]?.messages.at(-1)?.role).toBe('tool');
  });
});

describe('the switches during a turn', () => {
  it('are read again before every model call, and a switch turned off stops the turn', async () => {
    let open = true;
    const complete = vi.fn(() => {
      open = false;
      return Promise.resolve(reply({ toolCalls: [toolCall], stop: 'tool_use' }));
    });
    const { dependencies, budget } = deps(scripted(complete), {
      gate: () => Promise.resolve(open ? OPEN : { ...OPEN, tenant: undefined }),
    });

    await expect(runTurn(dependencies, TURN, 'q')).rejects.toThrow(AssistantNotEnabledError);

    expect(complete).toHaveBeenCalledTimes(1);
    expect(budget.settle).toHaveBeenCalledWith(TURN, 110);
  });
});

describe('a deadline that passes while the switches are read', () => {
  it('ends the turn as a timeout and leaves no rejection nobody hears', async () => {
    const unheard = vi.fn();
    process.on('unhandledRejection', unheard);
    const complete = vi.fn(() => Promise.resolve(reply()));
    let reads = 0;
    const { dependencies, budget } = deps(scripted(complete), {
      modelCallTimeoutMs: 5,
      // The first read opens the turn; the second, before the model call, is slow.
      gate: async () => {
        reads += 1;
        if (reads > 1) await new Promise((resolve) => setTimeout(resolve, 30));
        return OPEN;
      },
    });

    const result = await runTurn(dependencies, TURN, 'q');
    await new Promise((resolve) => setImmediate(resolve));
    process.off('unhandledRejection', unheard);

    expect(unheard).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'done' });
    expect(budget.settle).toHaveBeenCalledWith(TURN, 110);
  });
});

describe('a turn that must not be shown as finished', () => {
  it('treats a reply cut off at the token limit as unavailable, and still books it', async () => {
    const model = scripted(() =>
      Promise.resolve(reply({ text: 'half a sen', stop: 'max_tokens', toolCalls: [toolCall] })),
    );
    const { dependencies, budget, read } = deps(model);

    const result = await runTurn(dependencies, TURN, 'Open RFIs?');

    expect(result).toMatchObject({ status: 'unavailable', reason: 'invalid_output' });
    expect(read).not.toHaveBeenCalled();
    expect(budget.settle).toHaveBeenCalledWith(TURN, result.costMicroUsd);
    expect(result.costMicroUsd).toBeGreaterThan(0);
  });

  it('ends at its deadline while a tool hangs, and a late result changes nothing', async () => {
    let answer: (value: ReturnType<typeof reading>) => void = () => undefined;
    const hanging = vi.fn(
      () =>
        new Promise<ReturnType<typeof reading>>((resolve) => {
          answer = resolve;
        }),
    );
    const model = scripted(() =>
      Promise.resolve(reply({ toolCalls: [toolCall], stop: 'tool_use' })),
    );
    const { dependencies, budget, onModelError } = deps(model, {
      tools: [tool(hanging)],
      turnTimeoutMs: 30,
    });

    const result = await runTurn(dependencies, TURN, 'Open RFIs?');
    answer(reading([record('1')]));
    await new Promise((resolve) => setImmediate(resolve));

    expect(result).toMatchObject({ status: 'unavailable', reason: 'timeout' });
    expect(budget.settle).toHaveBeenCalledTimes(1);
    expect(onModelError).toHaveBeenCalledTimes(1);
    expect(result.trace).toEqual([{ tool: 'list_rfis', outcome: 'timed_out', records: 0 }]);
  });
});

describe('a turn that fails while it is being set up', () => {
  it('gives its reservation back at once', async () => {
    const { dependencies, budget } = deps(
      scripted(() => Promise.resolve(reply())),
      {
        context: context({
          may: () => {
            throw new Error('The rights could not be read.');
          },
        }),
      },
    );

    await expect(runTurn(dependencies, TURN, 'Open RFIs?')).rejects.toThrow('could not be read');
    expect(budget.reserve).toHaveBeenCalledTimes(1);
    expect(budget.release).toHaveBeenCalledWith(TURN);
  });
});
