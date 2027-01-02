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

  it.each([
    ['a number joined to a Latin letter', 'Tel0501234567', '0501234567'],
    ['a number joined to an Arabic letter', 'على٠٥٠١٢٣٤٥٦٧', '٠٥٠١٢٣٤٥٦٧'],
    ['a number in Persian digits', 'call ۰۵۰۱۲۳۴۵۶۷', '۰۵۰۱۲۳۴۵۶۷'],
    ['a number with underscores', 'call 050_123_4567', '4567'],
    ['double spaces around dashes', 'call 050  -  123  -  4567', '4567'],
    ['a mobile without its leading zero', 'call 50 123 4567', '123 4567'],
    ['a passport number said in words', 'passport number is N1234567', 'N1234567'],
    ['a passport number written apart', 'Passport No: N 1234567', '1234567'],
    ['an amount after its currency', 'paid AED 4,500,000 today', '4,500,000'],
    ['an amount in millions', 'about 2.4 million dirhams', '2.4'],
    ['an amount in Arabic', 'المبلغ ٤٥٠٠٠٠ درهم', '٤٥٠٠٠٠'],
    ['an amount in Arabic words of size', 'بقيمة ٤٫٥ مليون درهم', '٤٫٥'],
    ['an amount in Persian digits', 'AED ۱۲۰۰۰', '۱۲۰۰۰'],
    ['a dollar amount', 'costs $12,000.', '12,000'],
    ['an amount with the currency joined', 'USD4.5m claimed', '4.5'],
    ['a size without its currency', 'worth 4.5 million', '4.5'],
    ['two names written together', 'ask SaraHaddad', 'Haddad'],
    ['a name joined to its article', 'ask AlHaddad', 'Haddad'],
    ['an Arabic name with the article', 'سلمها الخليل', 'خليل'],
    ['an Arabic name after to-the', 'أرسل للخليل', 'خليل'],
    ['an Arabic name after and-for', 'ولخليل', 'خليل'],
  ])('takes %s out', async (_label, text, secretPart) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    expect(sentText(sent)).not.toContain(secretPart);
  });

  it('takes amounts out of the text of records and puts them back into the answer', async () => {
    const content = JSON.stringify({ title: 'Variation of AED 75,000', total: 2 });
    const { sent, port } = spy((got) => ({ text: JSON.stringify(got.messages) }));

    const reply = await port.complete(
      request('x', { messages: [{ role: 'tool', results: [{ callId: 'c1', content }] }] }),
    );

    expect(sentText(sent)).not.toContain('75,000');
    expect(reply.text).toContain('AED 75,000');
  });

  it.each([
    ['an amount and then a dashed number', 'AED 500 050-123-4567', ['500', '123', '4567']],
    ['an amount and then an Emirates ID', 'AED 500 784-1990-1234567-1', ['500', '1990', '1234567']],
    ['an amount and then an IBAN', '5 dirhams AE07 0331 2345 6789 0123 456', ['0331', '0123']],
    ['a number with direction marks in it', 'call 050\u200e123\u200f4567', ['123', '4567']],
  ])('leaves nothing of %s', async (_label, text, left) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    for (const part of left) expect(sentText(sent)).not.toContain(part);
  });

  it.each([
    ['Dr.Ahmed Mansoori', 'ask Ahmed', 'Ahmed'],
    ['Haddad, Sara', 'ask Sara Haddad', 'Haddad'],
    ['Khalid(HSE) Noor', 'ask Khalid', 'Khalid'],
    ['\u200fSalem\u200f Bakr', 'ask Salem', 'Salem'],
    ['Salem Bakr', 'ask Sa\u200flem', 'lem'],
  ])('finds the person stored as %j', async (stored, text, secretPart) => {
    const { sent, port } = spy();

    await port.complete(request(text, { personNames: [stored] }));

    expect(sentText(sent)).not.toContain(secretPart);
  });

  it.each([
    ['25.000.000.000 dirhams', ['25']],
    ['25 000 000 000 AED', ['25']],
    ['12 500 000 000 AED', ['12', '500']],
    ['1 050 000 000 AED', ['1 ', '050']],
    ['AED 1 050 000 000', ['1 ', '050']],
  ])('leaves no leading digits of %s', async (amount, left) => {
    const { sent, port } = spy();

    await port.complete(request(`paid ${amount} today`));

    const [message] = sent[0]?.messages ?? [];
    const got = message?.role === 'user' ? message.text.replace(/⟨[a-z-]+-\d+⟩/g, '') : '';
    for (const part of left) expect(got).not.toContain(part);
  });

  it.each([
    ['an email address', 'write to sa\u200fra\u200e@exam\u200fple.ae', ['sa', 'exam']],
    ['a passport number', 'Passport\u200f No:\u200e N\u200f1234567', ['1234567']],
    ['an amount', 'AED\u200f 4,5\u200e00,000', ['4,5', '000']],
    ['a name after a zero width space', 'ask\u200bSara', ['Sara']],
    ['a name after a direction mark', 'ask\u200fSara', ['Sara']],
  ])('is not put off by unseen characters in %s', async (_label, text, left) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    for (const part of left) expect(sentText(sent)).not.toContain(part);
  });

  it.each([
    ['+44 7911 123 456 £500', ['7911', '123', '456', '500']],
    ['+971 501 234 567 AED 500', ['971', '501', '234', '567', '500']],
    ['12\u200b0501234567', ['0501234567']],
    ['ask\u200bSara\u200b0501234567', ['Sara', '0501234567']],
  ])('leaves nothing of any value in %j', async (text, left) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    const [message] = sent[0]?.messages ?? [];
    const got = message?.role === 'user' ? message.text.replace(/⟨[a-z-]+-\d+⟩/g, '') : '';
    for (const part of left) expect(got).not.toContain(part);
  });

  it.each([
    ['050-123-4567,75000 AED', ['4567', '75000']],
    ['784-1990-1234567-1,75000 AED', ['1234567', '75000']],
    ['AED 75000,050-123-4567', ['75000', '123', '4567']],
    ['ref 75000,0501234567', ['0501234567']],
    ['on 3.12-05,75000 AED', ['75000']],
    ['write to sa\u{e0020}ra@exam\u{e0020}ple.ae today', ['sa', 'exam']],
    ['\u{e0020}\u{e0020}\u{e0020} AED 4,5\u{e0020}00,000 for sara@x.ae', ['4,5', '000', 'sara']],
  ])('hides each value of %j where it stands', async (text, left) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    const [message] = sent[0]?.messages ?? [];
    const got = message?.role === 'user' ? message.text.replace(/⟨[a-z-]+-\d+⟩/g, '') : '';
    for (const part of left) expect(got).not.toContain(part);
  });

  const FIGURES = Array.from({ length: 12 }, (_, at) => `7${String(at).padStart(2, '0')},000`);

  it.each([
    ['spaces and a currency after', `${FIGURES.join(' ')} AED`],
    ['commas and a currency after', `${FIGURES.join(',')} dirhams`],
    ['a currency before', `AED ${FIGURES.join(' ')}`],
    ['a size after', `${FIGURES.join(' ')} million`],
  ])('hides every one of a long list of figures with %s', async (_label, text) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    expect(sentText(sent)).not.toMatch(/7\d\d,000/);
  });

  it.each(['1.0501234567', '4-0501234567', '2.050 123 4567', 'no 7-971501234567', '3.501234567'])(
    'finds the phone number in "%s"',
    async (text) => {
      const { sent, port } = spy();

      await port.complete(request(text));

      expect(sentText(sent)).not.toMatch(/123 ?4567/);
    },
  );

  it.each([
    ['جنيه', 'المبلغ 45000 جنيه', '45000'],
    ['دينار', 'دينار 45000', '45000'],
    ['دنانير', '45000 دنانير', '45000'],
    ['روبية', 'روبية 500000', '500000'],
    ['ر.س', '45000 ر.س', '45000'],
    ['ر.س before the figure', 'ر.س 45000', '45000'],
    ['lakh rupees', 'pay 12 lakh rupees', '12'],
    ['rupees first', 'rupees 500000', '500000'],
    ['KD', 'KD 45000', '45000'],
    ['S.R.', 'S.R. 45000', '45000'],
    ['English dinars', 'pay 45000 dinars', '45000'],
    ['روبيه', 'روبيه 500000', '500000'],
    ['روبيات', '500000 روبيات', '500000'],
    ['crores', 'pay 12 crores', '12'],
    ['lacs', 'pay 12 lacs', '12'],
    ['one lac of rupees', 'pay 1 lac rupees', '1 lac'],
  ])('takes out an amount written with %s', async (_, text, hidden) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    expect(sentText(sent)).not.toContain(hidden);
  });

  it.each([
    ['a line separator', '050\u2028123\u20284567'],
    ['a paragraph separator', '050\u2029123\u20294567'],
    ['middle dots', '050·123·4567'],
    ['many line breaks', `050${'\n'.repeat(12)}123${'\r\n'.repeat(12)}4567`],
    ['bars', '050 | 123 | 4567'],
    ['commas', '050, 123, 4567'],
    ['Arabic commas', '050، 123، 4567'],
  ])('takes out a phone number split by %s', async (_, number) => {
    const { sent, port } = spy();

    await port.complete(request(`call ${number}`));

    expect(sentText(sent)).not.toContain('4567');
    expect(sentText(sent)).not.toContain('123');
  });

  it('reads long runs of line breaks and commas quickly', async () => {
    const { port } = spy();
    const started = performance.now();

    await port.complete(request(`0${'\n'.repeat(5_000)}${'0\n\n,|'.repeat(2_000)}x`));

    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('reads a long run of figures quickly', async () => {
    const { port } = spy();
    const started = performance.now();

    await port.complete(request('1,'.repeat(6_000)));

    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('leaves two dates side by side alone', async () => {
    const { sent, port } = spy();
    const text = 'from 2027-01-01 to 2027-02-01, revised 2027-03-01';

    await port.complete(request(text));

    expect(sent[0]?.messages).toEqual([{ role: 'user', text }]);
  });

  it('answers at once with the names of five thousand people', async () => {
    const names = Array.from({ length: 5_000 }, (_, at) => {
      const tag = at.toString(26).replace(/\d/g, (digit) => 'qrstuvwxyz'[Number(digit)] ?? 'q');
      return `Given${tag} Middle${tag} Family${tag}`;
    });
    const { sent, port } = spy();
    const text = `${'the slab pour was moved to another day. '.repeat(500)} ask ${names[4_999] ?? ''}`;
    const started = performance.now();

    for (let call = 0; call < 8; call += 1) {
      await port.complete(request(text, { personNames: names }));
    }

    // The single pattern took seconds for one call; a slow machine has room to spare here.
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(sentText(sent)).not.toContain('Family');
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
    /** The quickest of a few runs, which a busy machine disturbs least. */
    const timeOf = async (marks: number): Promise<number> => {
      const text = `x${'\u0301'.repeat(marks)}z`;
      const times: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        const started = performance.now();
        await port.complete(request(text, { personNames: [marked] }));
        times.push(performance.now() - started);
      }
      return Math.min(...times);
    };

    const short = await timeOf(2_000);
    const long = await timeOf(32_000);

    // Sixteen times the text: in step with it takes 16 times as long, its square 256 times.
    expect(long).toBeLessThan(Math.max(short, 2) * 64);
  });

  it.each([
    ['a colon', 'AED: 4,500,000'],
    ['an equals sign', 'AED = 4500'],
    ['a label', 'Price (AED): 4500000'],
    ['brackets', 'AED (4,500,000)'],
    ['a full stop', 'AED. 4500'],
    ['a stroke', 'AED/250,000'],
    ['a tab', 'AED\t250,000'],
    ['a line break', 'AED\n4500'],
    ['a stroke and dash after the figure', '4,500/- AED'],
    ['the currency in brackets', '4500 (AED)'],
    ['a word before the dirhams', '4,500 UAE dirhams'],
    ['a word before the dollars', '4,500 US dollars'],
    ['a plural code', 'AEDs 4500'],
    ['a word between', 'AED approx. 250,000'],
    ['Arabic with a colon', 'درهم: ٤٥٠٠'],
    ['the Arabic currency with its country', 'درهم إماراتي ٤٥٠٠'],
    ['an Arabic amount in brackets', 'مبلغ وقدره (٢٥٠٠٠٠) درهم'],
    ['a range with a word', 'AED 100,000 to 200,000'],
    ['a range with a dash', '100,000 - 200,000 AED'],
    ['a list', '1,000, 2,000 AED'],
    ['rupees', 'INR 4500'],
    ['Egyptian pounds', '4500 EGP'],
    ['francs', 'CHF 4,500'],
    ['Pakistani rupees', 'PKR approx. 250000'],
    ['Jordanian dinars', 'JOD 4500'],
    ['the short riyal', 'SR 4500'],
    ['the short riyal after the figure', '4500 SR'],
    ['the short rupee', 'Rs. 4,500'],
  ])('leaves no long figure where a currency is named, after %s', async (_label, text) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    const [message] = sent[0]?.messages ?? [];
    const got = message?.role === 'user' ? message.text : '';
    // Only the numbers of the placeholders are left, and they are short.
    expect(got.replace(/⟨[a-z-]+-\d+⟩/g, '')).not.toMatch(/\p{Nd}{3}/u);
  });

  it('hides the long figures of a whole record when one part of it names the currency', async () => {
    const content = JSON.stringify({ currency: 'AED', value: '4500000', retention: 225000 });
    const { sent, port } = spy();

    await port.complete(
      request('x', { messages: [{ role: 'tool', results: [{ callId: 'c1', content }] }] }),
    );

    expect(sentText(sent)).not.toMatch(/4500000|225000/);
  });

  it.each(['02/01/2027', '05.03.2027', '01-02-2027', '٠٢/٠١/٢٠٢٧'])(
    'does not take the day-first date %s for a phone number',
    async (date) => {
      const { sent, port } = spy();
      const text = `due ${date} at 10:30, then call`;

      await port.complete(request(text));

      expect(sent[0]?.messages).toEqual([{ role: 'user', text }]);
    },
  );

  it('still takes a phone number that follows a date', async () => {
    const { sent, port } = spy();

    await port.complete(request('on 02/01/2027 0501234567'));

    expect(sentText(sent)).not.toContain('0501234567');
    expect(sentText(sent)).toContain('02/01/2027');
  });

  it.each([
    ['a line break', 'call 050\n123 4567'],
    ['a Windows line break', 'call 050\r\n1234567'],
    ['a line break written in a record', JSON.stringify({ note: 'call 050\n123\n4567' })],
  ])('takes a phone number split over %s', async (_label, text) => {
    const { sent, port } = spy();

    await port.complete(request(text));

    const [message] = sent[0]?.messages ?? [];
    const got = message?.role === 'user' ? message.text : '';
    expect(got.replace(/⟨[a-z-]+-\d+⟩/g, '')).not.toMatch(/\p{Nd}{3}/u);
  });

  it('does not take every figure of a text for money because it names an SR reference', async () => {
    const { sent, port } = spy();
    const text = 'see the SR list: 12500 blocks';

    await port.complete(request(text));

    expect(sent[0]?.messages).toEqual([{ role: 'user', text }]);
  });

  it('takes both of two addresses written on to each other', async () => {
    const { sent, port } = spy();

    await port.complete(request('mail a@site.ae_omar@site.ae today'));

    expect(sentText(sent)).not.toMatch(/omar|site\.ae/);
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
