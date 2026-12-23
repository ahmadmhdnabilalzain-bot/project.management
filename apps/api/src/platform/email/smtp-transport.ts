import nodemailer from 'nodemailer';
import type { MailServerConfig } from '../../config/mail-config.js';
import type { EmailOutcome, EmailTransport } from './email-transport.js';

const CONNECT_TIMEOUT_MS = 10_000;
const SOCKET_TIMEOUT_MS = 30_000;

/** What a failure means once the message was offered, by the reply classes of RFC 5321. */
export function outcomeOf(error: unknown): Exclude<EmailOutcome, 'accepted'> {
  const { responseCode, command } = (error ?? {}) as { responseCode?: number; command?: string };
  // No answer from the server: the message may be there.
  if (responseCode === undefined) return 'unknown';
  if (responseCode < 500) return 'unavailable';
  // 530 and 535 are about our own login, not about the message: an operator can mend them.
  if (responseCode === 530 || responseCode === 535) return 'unavailable';
  return command === 'RCPT TO' ? 'address_refused' : 'refused';
}

type Transporter = Pick<
  ReturnType<typeof nodemailer.createTransport>,
  'verify' | 'sendMail' | 'close'
>;

const connect = (server: MailServerConfig): Transporter =>
  nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.secure,
    // A document never travels in clear.
    requireTLS: !server.secure,
    ...(server.auth === null ? {} : { auth: server.auth }),
    connectionTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

export function smtpTransport(
  server: MailServerConfig,
  open: (server: MailServerConfig) => Transporter = connect,
): EmailTransport {
  return {
    send: async (message, signal) => {
      signal.throwIfAborted();
      const transport = open(server);
      try {
        // Reaching and signing in first: a failure here is certain to have sent nothing.
        try {
          await transport.verify();
        } catch {
          return 'unavailable';
        }
        if (signal.aborted) return 'unavailable';
        const cut = new Promise<never>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              transport.close();
              reject(new Error('cut off'));
            },
            { once: true },
          );
        });
        const sent = transport.sendMail({
          from: server.from,
          to: [{ name: '', address: message.to }],
          subject: message.subject,
          text: message.text,
          // The id of the message at the sender's own domain.
          messageId: `<${message.messageId}@${server.from.slice(server.from.lastIndexOf('@') + 1)}>`,
          attachments: message.attachments.map((file) => ({
            filename: file.filename,
            contentType: file.contentType,
            content: Buffer.from(file.content),
          })),
        });
        await Promise.race([sent, cut]);
        return 'accepted';
      } catch (error) {
        // Never the error itself: a server's reply often repeats the address.
        return outcomeOf(error);
      } finally {
        transport.close();
      }
    },
  };
}
