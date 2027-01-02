import { ASSISTANT_LIMITS } from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import { composeAnswer } from '../../../src/modules/assistant/answer/compose.js';
import { FakeModelAdapter } from '../../../src/modules/assistant/model/fake-model.adapter.js';
import { ToolExecutor } from '../../../src/modules/assistant/tools/tool-executor.js';
import type { AskContext, AssistantTool } from '../../../src/platform/assistant-tools/tool.js';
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
    expect(content).toMatchObject({ truncated: true });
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

describe('what a record says to the model', () => {
  const HOSTILE = `a\u202Eb\u0007c${'x'.repeat(3_000)}`;

  it('is made safe and capped in every text field, for the answer too', async () => {
    const row = record('1', {
      ref: HOSTILE,
      title: HOSTILE,
      status: HOSTILE,
      facts: [{ label: { en: 'Due', ar: 'الاستحقاق' }, value: HOSTILE }],
    });
    const { executor } = executorOf([tool(() => Promise.resolve(reading([row])))]);

    const content = await executor.run(call());

    const [kept] = executor.records.values();
    const texts = [kept?.ref, kept?.title, kept?.status, kept?.facts?.[0]?.value];
    for (const text of texts) {
      expect(text).toMatch(/^abc/);
      expect(text).not.toContain('\u202E');
      expect(text).not.toContain('\u0007');
    }
    for (const short of texts.slice(0, 3)) {
      // One more for the ellipsis that says the text was cut.
      expect(short?.length).toBeLessThanOrEqual(ASSISTANT_LIMITS.titleCharacters + 1);
    }
    expect(texts[3]?.length).toBeLessThanOrEqual(ASSISTANT_LIMITS.longTextCharacters + 1);
    expect(content).not.toMatch(/\u202E|\\u202[eE]|\\u0007/);
    expect(content.length).toBeLessThanOrEqual(ASSISTANT_LIMITS.toolResultCharacters);
  });

  it('withholds a record whose class nobody knows', async () => {
    const unknown = record('1', { dataClass: 'S9' as never, title: 'Unclassified matter' });
    const { executor } = executorOf([tool(() => Promise.resolve(reading([unknown])))], {
      maxClass: 'S2',
    });

    const content = await executor.run(call());

    expect(content).not.toContain('Unclassified matter');
    expect(JSON.parse(content)).toMatchObject({ withheld: 1 });
    expect(executor.records.size).toBe(0);
  });
});

describe('a register asked twice', () => {
  it('says what the later reading found, not that the earlier one found nothing', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(reading([]))
      .mockResolvedValueOnce(reading([record('1')]));
    const { executor } = executorOf([tool(read)]);

    await executor.run(call('list_rfis', { status: 'open' }));
    await executor.run(call('list_rfis', { status: 'open' }));
    const answer = composeAnswer('[[rec:rfi:1]]', executor, AS_OF);

    expect(answer.parts.map((part) => part.kind)).toEqual(['records']);
  });

  it('keeps both readings when the arguments differ', async () => {
    const read = vi.fn(() => Promise.resolve(reading([])));
    const { executor } = executorOf([tool(read)]);

    await executor.run(call('list_rfis', { status: 'open' }));
    await executor.run(call('list_rfis', { status: 'closed' }));

    expect(executor.readings).toHaveLength(2);
  });
});

describe('the fake model', () => {
  it('matches a global pattern every time it is asked', async () => {
    const model = new FakeModelAdapter([{ match: /rfi/g, calls: [{ name: 'list_rfis' }] }]);
    const ask = () =>
      model.complete({
        system: '',
        messages: [{ role: 'user', text: 'rfi' }],
        tools: [],
        toolChoice: 'auto',
        maxOutputTokens: 1,
        signal: new AbortController().signal,
        personNames: [],
      });

    const first = await ask();
    const second = await ask();

    expect([first.stop, second.stop]).toEqual(['tool_use', 'tool_use']);
  });
});
