import nodemailer from 'nodemailer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { smtpAlerter } from './mailer.js';

const SMTP = { host: 'relay.example', port: 587, secure: false, from: 'a@example.com' };
const AUTH = { user: 'user', pass: 'pass' };

afterEach(() => vi.restoreAllMocks());

const options = (smtp: Parameters<typeof smtpAlerter>[0]): unknown => {
  const create = vi.spyOn(nodemailer, 'createTransport');
  smtpAlerter(smtp, ['b@example.com'], 'client');
  return create.mock.calls[0]?.[0];
};

describe('the alert mail transport', () => {
  it('demands an upgraded connection before a password goes over a plain port', () => {
    expect(options({ ...SMTP, auth: AUTH })).toMatchObject({ requireTLS: true, secure: false });
  });

  it.each([
    ['without a password', { ...SMTP, auth: null }],
    ['on a connection that starts encrypted', { ...SMTP, secure: true, port: 465, auth: AUTH }],
  ])('does not demand it %s', (_how, smtp) => {
    expect(options(smtp)).toMatchObject({ requireTLS: false });
  });
});
