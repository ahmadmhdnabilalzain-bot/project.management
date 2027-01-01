import { describe, expect, it } from 'vitest';
import type { AssistantModelPort, ModelReply, ModelRequest } from './model.port.js';
import { withoutPersonalData } from './without-personal-data.js';

const RECORD_ID = '0190c7a1-0000-7000-8000-000000001234';

const request = (text: string, over: Partial<ModelRequest> = {}): ModelRequest => ({
  system: 'rules',
  messages: [{ role: 'user', text }],
  tools: [],
  toolChoice: 'auto',
  maxOutputTokens: 10,
  signal: new AbortController().signal,
  personNames: ['Sara Haddad', 'عمر خليل', 'Nadia Al-Rashid', "Finn O'Neil", 'Li', 'أحمد', 'Renée'],
  ...over,
});

function spy(answer: (sent: ModelRequest) => Partial<ModelReply> = () => ({})) {
  const sent: ModelRequest[] = [];
  const inner: AssistantModelPort = {
    modelId: 'model-under-test',
    pricing: { input: 1, output: 2 },
    complete: (got) => {
      sent.push(got);
      return Promise.resolve({
        text: '',
        toolCalls: [],
        usage: { inputTokens: 0, outputTokens: 0 },
        stop: 'end',
        ...answer(got),
      });
    },
  };
  return { sent, port: withoutPersonalData(inner) };
}

const sentText = (sent: ModelRequest[]): string => JSON.stringify(sent[0]?.messages);

describe('withoutPersonalData', () => {
  it.each([
    ['an email address', 'write to sara.h@example.co.ae today', 'sara.h@example.co.ae'],
    ['an international phone number', 'call +971 50 123 4567', '123 4567'],
    ['a local mobile number', 'call 050-123-4567', '123-4567'],
    ['a number in Arabic digits', 'اتصل ٠٥٠١٢٣٤٥٦٧', '٠٥٠١٢٣٤٥٦٧'],
    ['an Emirates ID', 'id 784-1990-1234567-1', '1234567'],
    ['an IBAN', 'pay AE07 0331 2345 6789 0123 456', '0331'],
    ['a passport number', 'passport no. N1234567 expires', 'N1234567'],
    ['a full name', 'ask Sara Haddad about it', 'Haddad'],
    ['a first name alone', 'ask sara about it', 'sara'],
    ['an Arabic name with a joined word', 'أرسلها وعمر غدا', 'عمر'],
    ['a number with wider gaps', 'call 050  123  4567', '4567'],
    ['a number with other dashes and brackets', 'call (050) 123–4567', '4567'],
    ['a number with slashes and hard spaces', 'call 050/123\u00a04567', '4567'],
    ['a number without the plus', 'call 971 50 123 4567', '123 4567'],
    ['a number after a full stop', 'Tel.0501234567', '0501234567'],
    ['a part of a hyphenated name', 'ask Rashid', 'Rashid'],
    ['a hyphenated name written apart', 'ask Nadia Al Rashid', 'Rashid'],
    ['a name with a curly apostrophe', 'ask O’Neil', 'Neil'],
    ['a name of two letters', 'ask Li today', 'Li '],
    ['an Arabic name without its hamza', 'ارسل الى احمد', 'احمد'],
    ['an Arabic name with vowel marks', 'قال عُمَر', 'عُمَر'],
    ['a name stored composed and typed decomposed', 'ask Rene\u0301e', 'Ren'],
  ])('takes %s out of a question', async (_label, text, secretPart) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    expect(sentText(sent)).not.toContain(secretPart);
    expect(sent[0]?.personNames).toEqual([]);
  });

  it('takes it out of record text, earlier answers and earlier tool arguments', async () => {
    const { sent, port } = spy();

    await port.complete(
      request('x', {
        messages: [
          {
            role: 'assistant',
            text: 'Haddad raised it',
            toolCalls: [{ id: 'c1', name: 't', args: { search: 'Sara Haddad' } }],
          },
          {
            role: 'tool',
            results: [{ callId: 'c1', content: '{"title":"Crane — Sara Haddad a@b.ae"}' }],
          },
        ],
      }),
    );

    expect(sentText(sent)).not.toMatch(/Haddad|Sara|a@b\.ae/);
  });

  it('leaves record ids, references, dates and other words alone', async () => {
    const { sent, port } = spy();
    const text = `[[rec:rfi:${RECORD_ID}]] RFI-MT1-0001 due 2027-01-01, Sarah's 12.5% of 1,250,000`;

    await port.complete(request(text));

    expect(sent[0]?.messages).toEqual([{ role: 'user', text }]);
  });

  it('finds them in record text after a line break or a tab, and keeps the text readable', async () => {
    const { sent, port } = spy();
    const content = JSON.stringify({ title: 'Crane\nSara\n0501234567\t0507654321', total: 2 });

    await port.complete(
      request('x', { messages: [{ role: 'tool', results: [{ callId: 'c1', content }] }] }),
    );

    const [message] = sent[0]?.messages ?? [];
    const got = message?.role === 'tool' ? (message.results[0]?.content ?? '') : '';
    expect(got).not.toMatch(/Sara|0501234567|0507654321/);
    expect(JSON.parse(got)).toMatchObject({ total: 2 });
  });

  it.each([' ', '  ', ' / ', ' - ', '\t', ', ', ' (or) ', '.'])(
    'leaves nothing of two numbers written side by side with "%s"',
    async (separator) => {
      const { sent, port } = spy();
      const text = `+971501234567${separator}0507654321${separator}784-1990-1234567-1`;

      await port.complete(request(text));

      expect(sentText(sent)).not.toMatch(/501234567|7654321|1234567/);
    },
  );

  it('does not cut into a record id that follows a number', async () => {
    const { sent, port } = spy();

    await port.complete(request(`0501234567 ${RECORD_ID}`));

    expect(sentText(sent)).toContain(RECORD_ID);
    expect(sentText(sent)).not.toContain('0501234567');
  });

  it.each([
    ['after a vowelled joined word', 'أرسلها وَعمر غدا', 'عمر'],
    ['right after an emoji', 'thanks ❤️Sara', 'Sara'],
    ['without the accent it is stored with', 'ask Renee', 'Renee'],
  ])('finds a name %s', async (_label, text, secretPart) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    expect(sentText(sent)).not.toContain(secretPart);
  });

  it('is not slowed to a halt by a name full of marks', async () => {
    const { port } = spy();
    const marked = `x${'\u0301'.repeat(40)}y`;
    const started = performance.now();

    await port.complete(request(`x${'\u0301'.repeat(2_000)}z`, { personNames: [marked] }));

    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('does not take a short name out of an ordinary word of the same letters', async () => {
    const { sent, port } = spy();

    await port.complete(request('the li element'));

    expect(sent[0]?.messages).toEqual([{ role: 'user', text: 'the li element' }]);
  });

  it('puts the words back into the answer and into the arguments of a tool call', async () => {
    const { port } = spy((got) => {
      const first = got.messages[0];
      const seen = first?.role === 'user' ? first.text : '';
      return { text: seen, toolCalls: [{ id: 'c1', name: 't', args: { search: [seen] } }] };
    });
    const text = 'ask Sara Haddad at +971501234567';

    const reply = await port.complete(request(text));

    expect(reply.text).toBe(text);
    expect(reply.toolCalls[0]?.args).toEqual({ search: [text] });
  });

  it('writes the same messages the same way on every call of a turn', async () => {
    const { sent, port } = spy();
    const first = request('ask Sara Haddad or a@b.ae');

    await port.complete(first);
    await port.complete({
      ...first,
      messages: [...first.messages, { role: 'user', text: 'and c@d.ae and a@b.ae' }],
    });

    expect(sent[1]?.messages[0]).toEqual(sent[0]?.messages[0]);
  });

  it('keeps the model name and price of the adapter it wraps', () => {
    const { port } = spy();

    expect([port.modelId, port.pricing]).toEqual(['model-under-test', { input: 1, output: 2 }]);
  });
});
