import { ASSISTANT_LIMITS } from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ToolExecutor } from '../../../src/modules/assistant/tools/tool-executor.js';
import type { AskContext, AssistantTool } from '../../../src/modules/assistant/tools/tool.js';
import { AS_OF, context, reading, record, tool } from './support.js';

function executorOf(tools: AssistantTool[], over: Partial<AskContext> = {}) {
  const onFailure = vi.fn();
  const asker = context(over);
  const executor = new ToolExecutor({
    tools,
    context: asker,
    onFailure,
    now: () => AS_OF,
  });
  return { executor, onFailure, asker };
}
const call = (name = 'list_rfis', args: unknown = {}) => ({ id: 'c1', name, args });

describe('the tool executor', () => {
  it('neither offers nor runs a tool the asker lacks a permission for', async () => {
    const read = vi.fn(() => Promise.resolve(reading([record('1')])));
    const { executor } = executorOf([tool(read, { requires: ['rfi:view', 'project:view'] })], {
      may: (permission) => permission === 'rfi:view',
    });

    expect(executor.definitions()).toEqual([]);
    expect(await executor.run(call())).toContain('Nothing is there.');
    expect(read).not.toHaveBeenCalled();
    expect(executor.trace).toEqual([{ tool: 'unknown', outcome: 'refused', records: 0 }]);
  });

  it('passes the session context and checked arguments, and nothing else', async () => {
    const read = vi.fn(() => Promise.resolve(reading([])));
    const { executor, asker } = executorOf([tool(read)]);

    await executor.run(call('list_rfis', { status: 'open' }));
    const answer = await executor.run(call('list_rfis', { projectId: 'another' }));

    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(asker, { status: 'open' });
    expect(answer).toContain('Invalid arguments.');
    expect(executor.trace[1]?.outcome).toBe('invalid_arguments');
  });

  it('runs no more calls than the limit of a turn', async () => {
    const read = vi.fn(() => Promise.resolve(reading([])));
    const { executor } = executorOf([tool(read)]);

    for (let i = 0; i < ASSISTANT_LIMITS.toolCallsPerTurn + 2; i += 1) await executor.run(call());

    expect(read).toHaveBeenCalledTimes(ASSISTANT_LIMITS.toolCallsPerTurn);
    expect(executor.trace.at(-1)?.outcome).toBe('over_limit');
    expect(executor.exhausted).toBe(true);
  });

  it('reports a failed read and remembers it', async () => {
    const failure = new Error('database gone');
    const { executor, onFailure } = executorOf([tool(() => Promise.reject(failure))]);

    const answer = await executor.run(call());

    expect(answer).toContain('Do not say that nothing exists');
    expect(answer).not.toContain('database gone');
    expect(onFailure).toHaveBeenCalledWith('list_rfis', failure);
    expect(executor.failed).toBe(true);
  });

  it('keeps records above the class limit from the model and counts them', async () => {
    const rows = [record('1'), record('2', { dataClass: 'S2', title: 'Personal matter' })];
    const s1 = executorOf([tool(() => Promise.resolve(reading(rows)))]);
    const s2 = executorOf([tool(() => Promise.resolve(reading(rows)))], { maxClass: 'S2' });

    const content = await s1.executor.run(call());
    await s2.executor.run(call());

    expect(content).not.toContain('Personal matter');
    expect(JSON.parse(content)).toMatchObject({ withheld: 1, truncated: false });
    expect([...s1.executor.records.keys()]).toEqual(['rfi:1']);
    expect([...s2.executor.records.keys()]).toEqual(['rfi:1', 'rfi:2']);
  });

  it('caps the rows of one call and says that it did', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => record(String(i)));
    const { executor } = executorOf([tool(() => Promise.resolve(reading(rows)))]);

    const content = JSON.parse(await executor.run(call())) as { records: unknown[] };

    expect(content.records).toHaveLength(ASSISTANT_LIMITS.rowsPerToolCall);
    expect(content).toMatchObject({ total: 60, truncated: true });
  });

  it('keeps one result within the size limit and cites only what was shown', async () => {
    const long = { label: { en: 'Text', ar: 'نص' }, value: 'x'.repeat(5_000) };
    const rows = Array.from({ length: 25 }, (_, i) => record(String(i), { facts: [long] }));
    const { executor } = executorOf([tool(() => Promise.resolve(reading(rows)))]);

    const content = await executor.run(call());
    const shown = (JSON.parse(content) as { records: unknown[] }).records.length;

    expect(content.length).toBeLessThanOrEqual(ASSISTANT_LIMITS.toolResultCharacters);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(25);
    expect(executor.records.size).toBe(shown);
  });

  it('sends neither the path nor the class of a record to the model', async () => {
    const { executor } = executorOf([tool(() => Promise.resolve(reading([record('1')])))]);
    const content = await executor.run(call());
    expect(content).not.toContain('/projects/p/');
    expect(content).not.toContain('dataClass');
  });
});
