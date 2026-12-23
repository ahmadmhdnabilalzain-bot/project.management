import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { loadConfigFromProcess } from '../../config/index.js';
import { loadRelayConfigFromProcess } from '../../config/process-config.js';
import { createProcessLogger } from '../../processes/process-runtime.js';
import { registerSensitiveEnvironment } from './registered-values.js';
import { scrubString } from './sensitive-data.js';

/** Characters that every encoding changes. No pattern knows this text: only registration does. */
const VALUE = 'Zq7 pw/+=&"x:é';
const forms = [
  VALUE,
  encodeURIComponent(VALUE),
  encodeURIComponent(VALUE).replaceAll(/%[0-9A-F]{2}/g, (byte) => byte.toLowerCase()),
  encodeURIComponent(encodeURIComponent(VALUE)),
  encodeURI(VALUE),
  new URLSearchParams({ v: VALUE }).toString().slice(2),
  JSON.stringify(VALUE).slice(1, -1),
];

const capture = () => {
  const lines: string[] = [];
  const logger = createProcessLogger(
    { logLevel: 'info', client: 'acme-build', version: '1', commit: 'abcdef1' },
    'relay',
    {
      write: (line) => {
        lines.push(line);
      },
    },
  );
  return { logger, lines };
};

/** No form of the value, raw or as JSON writes it, may be in the output. */
const expectAbsent = (output: string, value: readonly string[] = forms): void => {
  for (const form of value) {
    expect(output).not.toContain(form);
    expect(output).not.toContain(JSON.stringify(form).slice(1, -1));
  }
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('registered sensitive values', () => {
  it.each([
    'DATABASE_URL',
    'EVENTS_RELAY_DATABASE_URL',
    'VALKEY_URL',
    'SESSION_VALKEY_URL',
    'DATABASE_MIGRATION_URL',
    'ATTACHMENT_SWEEPER_DATABASE_URL',
  ])('take the password of %s, in every encoding', (variable) => {
    const password = `${variable} pw@1`;
    registerSensitiveEnvironment({
      [variable]: `redis://user:${encodeURIComponent(password)}@host:1/0`,
    });

    for (const form of [password, encodeURIComponent(password)]) {
      expect(scrubString(`a ${form} b`)).toBe('a [redacted] b');
    }
  });

  it.each([
    'S3_SECRET_ACCESS_KEY',
    'S3_UPLOAD_SECRET_ACCESS_KEY',
    'S3_DOCUMENT_SECRET_ACCESS_KEY',
    'OIDC_CLIENT_SECRET',
    'SESSION_LOCAL_KEK',
    'AUTH_IP_PEPPER',
    'SMTP_PASSWORD',
    'EVENTS_SIGNING_PRIVATE_KEY',
    'CRYPTO_DEV_ROOT_KEY',
    'ATTENDANCE_DEVICE_SECRET_SEALING_KEY',
  ])('take the value of %s', (variable) => {
    registerSensitiveEnvironment({ [variable]: `value-of-${variable}` });

    expect(scrubString(`<value-of-${variable}>`)).toBe('<[redacted]>');
  });

  it('take every entry of a list and every value of the OTLP headers', () => {
    registerSensitiveEnvironment({
      CRYPTO_DEV_RETIRED_ROOT_KEYS: 'retired-one, retired-two',
      OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer otlp-token-1,x-team=otlp-token-2',
    });

    expect(scrubString('retired-one retired-two otlp-token-1 otlp-token-2')).toBe(
      '[redacted] [redacted] [redacted] [redacted]',
    );
  });

  it('leave out values under 6 characters and the local development defaults', () => {
    registerSensitiveEnvironment({
      OIDC_CLIENT_SECRET: 'five5',
      DATABASE_URL: 'postgres://pm_app:pm_app_dev@localhost/pm',
      S3_SECRET_ACCESS_KEY: 'minio_dev_password',
    });

    const text = 'five5 pm_app_dev minio_dev_password';
    expect(scrubString(text)).toBe(text);
  });

  it('are removed from every line of the real process logger, wherever they appear', () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DEPLOYMENT_PROFILE', 'local');
    vi.stubEnv('VALKEY_URL', `redis://:${encodeURIComponent(VALUE)}@valkey:6379`);
    vi.stubEnv('EVENTS_RELAY_DATABASE_URL', 'postgres://pm_relay:relay-pw-123@db/pm');
    vi.stubEnv('EVENTS_SIGNING_KEY_ID', 'k1');
    vi.stubEnv('EVENTS_SIGNING_PRIVATE_KEY', 'signing-private-key-value');
    loadRelayConfigFromProcess();
    const { logger, lines } = capture();

    for (const form of forms) {
      logger.warn({ note: form, [form]: 1, nested: { list: [form] } }, `message ${form}`);
      logger.warn({ err: new Error(`refused ${form}`, { cause: new Error(form) }) });
      logger.child({ target: form }).warn('%s and %j', form, { form });
    }
    logger.warn({ a: 'relay-pw-123', b: 'signing-private-key-value' });

    const output = lines.join('');
    expectAbsent(output);
    expectAbsent(output, ['relay-pw-123', 'signing-private-key-value']);
    expect(output).toContain('message [redacted]');
    lines.forEach((line) => {
      expect(() => JSON.parse(line) as unknown).not.toThrow();
    });
  });

  it('are removed from every line of the real API logger', () => {
    vi.stubEnv('DATABASE_URL', `postgres://pm_app:${encodeURIComponent(VALUE)}@db/pm`);
    vi.stubEnv('DEPLOYMENT_PROFILE', 'local');
    loadConfigFromProcess();
    const { logger, lastLine } = createCapturingLogger();

    for (const form of forms) {
      logger.warn({ note: form, req: { url: `/x?v=${form}` } }, `message ${form}`);
      expectAbsent(JSON.stringify(lastLine()));
      logger.child({ context: form }).warn('child');
      expectAbsent(JSON.stringify(lastLine()));
    }
  });
});
