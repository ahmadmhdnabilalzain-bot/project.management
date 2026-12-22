import nodemailer from 'nodemailer';
import type { KeyGuardConfig } from './config.js';
import type { Alerter } from './guard.js';

const TIMEOUT_MS = 20_000;

export function smtpAlerter(
  smtp: KeyGuardConfig['smtp'],
  recipients: readonly string[],
  client: string,
): Alerter {
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    // With a password on a plain port, the connection must be upgraded before it is sent.
    requireTLS: smtp.auth !== null && !smtp.secure,
    ...(smtp.auth === null ? {} : { auth: smtp.auth }),
    connectionTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    send: async (subject, text) => {
      // Someone who holds shares of several installations must see which one this is.
      const body = `${text}\n\nInstallation: ${client}`;
      await transport.sendMail({ from: smtp.from, to: [...recipients], subject, text: body });
    },
  };
}
