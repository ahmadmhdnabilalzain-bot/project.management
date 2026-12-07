import { describe, expect, it } from 'vitest';
import { storeKeys } from './keys.js';

describe('storeKeys', () => {
  const built = [
    storeKeys.session('h'),
    storeKeys.revoked('h'),
    storeKeys.loginTransaction('h'),
    storeKeys.kcSession('https://idp.test', 'sid'),
    storeKeys.userSessions('https://idp.test', 'sub'),
    storeKeys.pendingLoginsGlobal,
    storeKeys.pendingLoginsFor('ip'),
    storeKeys.rateWindow('login', 'ip', '203.0.113.9', 7),
    storeKeys.auditCap('auth.login.started', 'ip', 7),
  ];

  it('puts every key under the pm: prefix', () => {
    for (const key of built) {
      expect(key.startsWith('pm:')).toBe(true);
    }
  });

  it('never embeds a raw subject, session id or address', () => {
    const joined = built.join('\n');

    expect(joined).not.toContain('203.0.113.9');
    expect(storeKeys.userSessions('https://idp.test', 'subject-xyz')).not.toContain('subject-xyz');
    expect(storeKeys.kcSession('https://idp.test', 'kc-sid-xyz')).not.toContain('kc-sid-xyz');
  });

  it('gives different issuers different user-session sets', () => {
    expect(storeKeys.userSessions('https://a.test', 'x')).not.toBe(
      storeKeys.userSessions('https://b.test', 'x'),
    );
  });
});
