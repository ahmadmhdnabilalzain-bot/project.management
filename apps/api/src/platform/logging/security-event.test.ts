import { describe, expect, it } from 'vitest';
import { runWithRequestContext } from '../context/request-context.js';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { securityEvent } from './security-event.js';

const CLIENT_IP = '198.51.100.7';

function logInRequest(environment: Record<string, string>) {
  const { logger, lastLine } = createCapturingLogger(environment);
  runWithRequestContext({ requestId: 'req-1', clientIp: CLIENT_IP }, () => {
    securityEvent(logger, 'auth.sign_in_failed', { reason: 'bad_password' });
  });
  return lastLine();
}

describe('securityEvent', () => {
  it('writes stream "security", the event name and the fields', () => {
    const line = logInRequest({ SECURITY_LOG_CLIENT_IP: 'true' });

    expect(line).toMatchObject({
      stream: 'security',
      event: 'auth.sign_in_failed',
      message: 'auth.sign_in_failed',
      level: 'warn',
      reason: 'bad_password',
      requestId: 'req-1',
    });
  });

  it('adds clientIp when SECURITY_LOG_CLIENT_IP is true', () => {
    expect(logInRequest({ SECURITY_LOG_CLIENT_IP: 'true' })).toMatchObject({ clientIp: CLIENT_IP });
  });

  it('omits clientIp when SECURITY_LOG_CLIENT_IP is false', () => {
    const line = logInRequest({ SECURITY_LOG_CLIENT_IP: 'false' });

    expect(line).not.toHaveProperty('clientIp');
    expect(JSON.stringify(line)).not.toContain(CLIENT_IP);
  });

  it('omits clientIp under the local profile default', () => {
    expect(logInRequest({})).not.toHaveProperty('clientIp');
  });

  it('drops a clientIp passed in the fields when the flag is off', () => {
    const { logger, lastLine } = createCapturingLogger({ SECURITY_LOG_CLIENT_IP: 'false' });

    securityEvent(logger, 'policy.denied', { clientIp: '203.0.113.9' });

    expect(JSON.stringify(lastLine())).not.toContain('203.0.113.9');
  });

  it('does not let a caller override the stream or the event name', () => {
    const { logger, lastLine } = createCapturingLogger();

    securityEvent(logger, 'qr.verification_failed', { stream: 'app', event: 'other' });

    expect(lastLine()).toMatchObject({ stream: 'security', event: 'qr.verification_failed' });
  });

  it('adds no clientIp to a security line logged outside a request', () => {
    const { logger, lastLine } = createCapturingLogger({ SECURITY_LOG_CLIENT_IP: 'true' });

    securityEvent(logger, 'rate_limit.rejected');

    expect(lastLine()).not.toHaveProperty('clientIp');
  });

  it('never adds clientIp to an ordinary line even when the flag is true', () => {
    const { logger, lastLine } = createCapturingLogger({ SECURITY_LOG_CLIENT_IP: 'true' });

    runWithRequestContext({ requestId: 'req-1', clientIp: CLIENT_IP }, () => {
      logger.warn({ stream: 'app' }, 'ordinary');
    });

    expect(lastLine()).not.toHaveProperty('clientIp');
  });
});

/*
 * Mutation notes (apply each to logger-options.ts or security-event.ts; the named test must fail):
 *  - Add `clientIp` back to the mixin unconditionally -> "never adds clientIp to an ordinary line".
 *  - Drop the `config.securityLogClientIp` check -> "omits clientIp when SECURITY_LOG_CLIENT_IP is false".
 *  - Drop the `isSecurityEvent` check -> the same ordinary-line test.
 *  - Stop removing `clientIp` from `fields` -> "drops a clientIp passed in the fields".
 */
