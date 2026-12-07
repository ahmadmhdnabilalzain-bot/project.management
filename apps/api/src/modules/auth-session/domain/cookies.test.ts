import { describe, expect, it } from 'vitest';
import {
  clearedSessionCookie,
  clearedTransactionCookie,
  countTransactionCookies,
  parseCookieHeader,
  SESSION_COOKIE,
  sessionCookie,
  transactionCookie,
  txCookieName,
} from './cookies.js';

describe('session cookie', () => {
  const cookie = sessionCookie('abc');
  const attributes = cookie.split('; ');

  it('is named with the __Host- prefix', () => {
    expect(SESSION_COOKIE).toBe('__Host-pm_sid');
    expect(cookie.startsWith('__Host-pm_sid=abc')).toBe(true);
  });

  it('has Secure, HttpOnly, Path=/ and SameSite=Strict', () => {
    expect(attributes).toEqual(
      expect.arrayContaining(['Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict']),
    );
  });

  it('has no Domain, Max-Age or Expires, so it ends with the browser session', () => {
    expect(cookie).not.toMatch(/domain=/i);
    expect(cookie).not.toMatch(/max-age=/i);
    expect(cookie).not.toMatch(/expires=/i);
  });

  it('is cleared with the same attributes and a past expiry', () => {
    const cleared = clearedSessionCookie();

    expect(cleared).toContain('Max-Age=0');
    expect(cleared).toContain('1970');
    expect(cleared).toMatch(/Secure; HttpOnly; SameSite=Strict/);
  });
});

describe('transaction cookie', () => {
  it('binds its name to the first 16 hex characters of the state hash', () => {
    expect(txCookieName('0123456789abcdef0123')).toBe('__Host-pm_tx_0123456789abcdef');
  });

  it('is Lax (the callback is a cross-site navigation), HttpOnly, Secure and lasts 600 seconds', () => {
    const cookie = transactionCookie('__Host-pm_tx_x', 'tx');

    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('Max-Age=600');
    expect(cookie).not.toMatch(/domain=/i);
    expect(clearedTransactionCookie('__Host-pm_tx_x')).toContain('Max-Age=0');
  });
});

describe('parseCookieHeader', () => {
  it('reads names and values and keeps the first duplicate', () => {
    const cookies = parseCookieHeader('a=1; b=2; a=3; broken; =x');

    expect(cookies.get('a')).toBe('1');
    expect(cookies.get('b')).toBe('2');
    expect(cookies.has('broken')).toBe(false);
  });

  it('returns an empty map without a header', () => {
    expect(parseCookieHeader(undefined).size).toBe(0);
  });

  it('counts login-transaction cookies', () => {
    const cookies = parseCookieHeader('__Host-pm_tx_a=1; __Host-pm_tx_b=2; __Host-pm_sid=3');

    expect(countTransactionCookies(cookies)).toBe(2);
  });
});
