import { describe, expect, it } from 'vitest';
import { smtpTransport } from './smtp-transport.js';

const SERVER = {
  host: 'mail.example.com',
  port: 587,
  secure: false,
  auth: null,
  from: 'no-reply@example.com',
};
const MESSAGE = {
  to: 'site@example.com',
  subject: 's',
  text: 't',
  messageId: 'documents.send.1',
  attachments: [],
};

const transporter = (over: { verify?: () => Promise<true>; sendMail?: () => Promise<never> }) => {
  const calls: string[] = [];
  return {
    calls,
    open: () => ({
      verify: over.verify ?? (() => Promise.resolve(true as const)),
      sendMail: over.sendMail ?? (() => Promise.resolve({} as never)),
      close: () => {
        calls.push('close');
      },
    }),
  };
};

describe('handing a message to the mail server', () => {
  it('says nothing was sent when the server cannot be reached', async () => {
    const fake = transporter({ verify: () => Promise.reject(new Error('refused')) });
    const transport = smtpTransport(SERVER, fake.open);
    await expect(transport.send(MESSAGE, new AbortController().signal)).resolves.toBe(
      'unavailable',
    );
  });

  it('cuts a send that is aborted, and says its fate is unknown', async () => {
    const abort = new AbortController();
    const fake = transporter({
      sendMail: () => {
        setTimeout(() => {
          abort.abort();
        }, 5);
        return new Promise<never>(() => undefined);
      },
    });
    const transport = smtpTransport(SERVER, fake.open);
    await expect(transport.send(MESSAGE, abort.signal)).resolves.toBe('unknown');
    expect(fake.calls).toContain('close');
  });
});
