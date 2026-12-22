import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { ConfigValidationError } from '../../../config/load-config.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from '../../crypto/crypto.errors.js';
import { logFailure } from './log-failure.js';

const FAKE_CONNECTION_STRING = 'postgres://app_user:hunter2pass@db.internal.example:5432/pm';

function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  return { logger: pino({ messageKey: 'message' }, stream), lines };
}

describe('logFailure', () => {
  it('does not log a connection string carried by a config error', () => {
    const { logger, lines } = captureLogger();
    const error = new ConfigValidationError([
      { variable: 'DATABASE_URL', problem: `invalid value ${FAKE_CONNECTION_STRING}` },
    ]);

    logFailure(logger, error, 'Audit verification could not run');

    const output = lines.join('');
    expect(output).not.toContain(FAKE_CONNECTION_STRING);
    expect(output).not.toContain('hunter2pass');
    expect(output).toContain('ConfigValidationError');
  });

  it('does not log a connection string echoed by a driver error or its cause', () => {
    const { logger, lines } = captureLogger();
    const error = Object.assign(
      new Error(`connect failed for ${FAKE_CONNECTION_STRING}`, {
        cause: new Error(FAKE_CONNECTION_STRING),
      }),
      { code: 'ECONNREFUSED' },
    );

    logFailure(logger, error, 'Audit verification could not run');

    const output = lines.join('');
    expect(output).not.toContain('hunter2pass');
    expect(output).toContain('ECONNREFUSED');
  });

  it('handles a thrown non-error', () => {
    const { logger, lines } = captureLogger();

    logFailure(logger, FAKE_CONNECTION_STRING, 'Audit verification could not run');

    expect(lines.join('')).not.toContain('hunter2pass');
    expect(lines.join('')).toContain('UnknownError');
  });

  it('gives the reason of a crypto refusal and nothing else of it', () => {
    const { logger, lines } = captureLogger();
    const error = new CryptoError(CRYPTO_ERROR_REASONS.recoveryNotNeeded, 'key material here', {
      cause: new Error(FAKE_CONNECTION_STRING),
    });

    logFailure(logger, error, 'keys-escrow-recover could not finish');

    const output = lines.join('');
    expect(output).toContain('"errorReason":"RECOVERY_NOT_NEEDED"');
    expect(output).not.toContain('key material here');
    expect(output).not.toContain('hunter2pass');
  });
});
