import { describe, expect, it } from 'vitest';
import { checkCsrf } from './csrf.js';

const publicOrigin = 'https://app.example.test';
const good = { 'x-pm-csrf': '1', origin: publicOrigin, 'sec-fetch-site': 'same-origin' };

describe('checkCsrf', () => {
  it('passes a request with all three layers correct', () => {
    expect(checkCsrf({ method: 'POST', headers: good, publicOrigin })).toBeNull();
  });

  it.each(['GET', 'HEAD', 'OPTIONS', 'get'])('does not check the safe method %s', (method) => {
    expect(checkCsrf({ method, headers: {}, publicOrigin })).toBeNull();
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('checks %s', (method) => {
    expect(checkCsrf({ method, headers: {}, publicOrigin })).toBe('missing-header');
  });

  it('rejects a missing or wrong custom header', () => {
    const { 'x-pm-csrf': _removed, ...withoutHeader } = good;

    expect(checkCsrf({ method: 'POST', headers: withoutHeader, publicOrigin })).toBe(
      'missing-header',
    );
    expect(
      checkCsrf({ method: 'POST', headers: { ...good, 'x-pm-csrf': '0' }, publicOrigin }),
    ).toBe('missing-header');
  });

  it('rejects a foreign or near-miss Origin', () => {
    for (const origin of ['https://evil.test', `${publicOrigin}.evil.test`, `${publicOrigin}/`]) {
      expect(checkCsrf({ method: 'POST', headers: { ...good, origin }, publicOrigin })).toBe(
        'bad-origin',
      );
    }
  });

  it('accepts no Origin only when Sec-Fetch-Site is same-origin', () => {
    const base = { 'x-pm-csrf': '1' };

    expect(
      checkCsrf({
        method: 'POST',
        headers: { ...base, 'sec-fetch-site': 'same-origin' },
        publicOrigin,
      }),
    ).toBeNull();
    expect(
      checkCsrf({
        method: 'POST',
        headers: { ...base, 'sec-fetch-site': 'cross-site' },
        publicOrigin,
      }),
    ).toBe('bad-fetch-site');
    expect(checkCsrf({ method: 'POST', headers: base, publicOrigin })).toBe('bad-origin');
  });

  it('rejects a cross-site Sec-Fetch-Site even with a matching Origin', () => {
    expect(
      checkCsrf({
        method: 'POST',
        headers: { ...good, 'sec-fetch-site': 'same-site' },
        publicOrigin,
      }),
    ).toBe('bad-fetch-site');
  });
});
