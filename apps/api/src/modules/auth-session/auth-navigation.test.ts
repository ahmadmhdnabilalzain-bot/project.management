import type { Meter } from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';
import {
  createFailureCounter,
  createRefusalRecorder,
  isPageNavigation,
  refusedSignInLocation,
  refusedStepUpLocation,
} from './auth-navigation.js';
import { SessionKeyUnavailableError } from './ports/session-key-provider.port.js';
import { SessionStoreUnavailableError } from './ports/session-store.port.js';
import { LoginBusyError } from './services/auth-flow.service.js';
import { NotSignedInError } from './services/auth-errors.js';
import { RateLimitedError } from './services/rate-limiter.js';

describe('where a refused navigation lands', () => {
  it('carries the waiting time of a busy sign-in', () => {
    const busy = new LoginBusyError(90);

    expect(refusedSignInLocation(busy)).toBe('/login-failed?code=LOGIN_BUSY&retry_in=2');
    expect(refusedStepUpLocation(busy, '/sign')).toBe('/sign?step_up=wait&retry_in=2');
  });

  it.each<[string, unknown]>([
    ['the session store', new SessionStoreUnavailableError({ cause: new Error('down') })],
    ['the key provider', new SessionKeyUnavailableError({ cause: new Error('down') })],
  ])('reports an outage of %s as one', (_what, error) => {
    expect(refusedSignInLocation(error)).toBe('/login-failed?code=SESSION_STORE_UNAVAILABLE');
  });
});

describe('what counts as a page navigation', () => {
  it.each([
    [{ 'sec-fetch-mode': 'navigate' }, true],
    [{ 'sec-fetch-mode': 'cors', accept: 'text/html' }, false],
    [{ accept: 'text/html,application/xhtml+xml' }, true],
    [{ accept: 'application/json' }, false],
    [{}, false],
  ])('%o is %s', (headers, expected) => {
    expect(isPageNavigation(headers)).toBe(expected);
  });
});

describe('recording a refused navigation', () => {
  function record(error: unknown) {
    const log = { warn: vi.fn(), error: vi.fn() };
    const count = vi.fn();
    createRefusalRecorder(log, count)(error, 'req-1');
    return { log, count };
  }

  it.each<[string, unknown]>([
    ['a rate limit', new RateLimitedError(30, 'client', 'stepUp')],
    ['a busy sign-in', new LoginBusyError()],
    ['a missing session', new NotSignedInError()],
  ])('warns about %s and counts no failure', (_what, error) => {
    const { log, count } = record(error);

    expect(log.warn).toHaveBeenCalledWith({ err: error, requestId: 'req-1' }, expect.any(String));
    expect(log.error).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['a store outage', new SessionStoreUnavailableError({ cause: new Error('down') })],
    ['a bug', new TypeError('x is undefined')],
  ])('logs %s as an error and counts it', (_what, error) => {
    const { log, count } = record(error);

    expect(log.error).toHaveBeenCalledWith({ err: error, requestId: 'req-1' }, expect.any(String));
    expect(log.warn).not.toHaveBeenCalled();
    expect(count).toHaveBeenCalledOnce();
  });
});

describe('the failure count', () => {
  it('is pm.auth.failures, without labels', () => {
    const add = vi.fn();
    const createCounter = vi.fn(() => ({ add }));

    createFailureCounter({ createCounter } as unknown as Meter)();

    expect(createCounter).toHaveBeenCalledExactlyOnceWith('pm.auth.failures', expect.anything());
    expect(add).toHaveBeenCalledExactlyOnceWith(1, {});
  });
});
