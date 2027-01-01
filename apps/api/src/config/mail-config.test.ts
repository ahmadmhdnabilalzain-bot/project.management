import { describe, expect, it } from 'vitest';
import { mailServerProblem } from './mail-config.js';

const FULL = {
  MAIL_SMTP_HOST: 'mail.example.com',
  MAIL_SMTP_PORT: 587,
  MAIL_SMTP_SECURE: 'false' as const,
  MAIL_FROM: 'no-reply@example.com',
  MAIL_ADDRESS_SEALING_KEY: Buffer.alloc(32, 1).toString('base64'),
  MAIL_ADDRESS_SEALING_KEY_ID: 'v1',
};

describe('mail settings', () => {
  it('are fine when complete, and when sending is simply off', () => {
    expect(mailServerProblem(FULL)).toBeNull();
    expect(
      mailServerProblem({
        MAIL_SMTP_PORT: 587,
        MAIL_SMTP_SECURE: 'false',
        MAIL_ADDRESS_SEALING_KEY_ID: 'v1',
      }),
    ).toBeNull();
  });

  it.each([
    [{ MAIL_SMTP_HOST: undefined }, 'MAIL_SMTP_HOST'],
    [{ MAIL_FROM: undefined }, 'MAIL_FROM'],
    [{ MAIL_ADDRESS_SEALING_KEY: undefined }, 'MAIL_ADDRESS_SEALING_KEY'],
    [{ MAIL_SMTP_USERNAME: 'u' }, 'MAIL_SMTP_PASSWORD'],
  ])('name what is missing when half set (%o)', (change, variable) => {
    expect(mailServerProblem({ ...FULL, ...change })?.variable).toBe(variable);
  });
});
