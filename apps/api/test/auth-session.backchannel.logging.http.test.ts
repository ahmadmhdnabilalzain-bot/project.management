import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  postLogoutToken as notify,
  startAuthApp,
} from './support/auth-session-harness.js';

// A file of its own: nestjs-pino keeps the first root logger of the process, so the capture
// must belong to the first application built here.
const lines: string[] = [];
const capture = { write: (line: string) => void lines.push(line) };

beforeEach(() => {
  lines.length = 0;
});
afterEach(closeAuthApps);

const auditEvents = () =>
  lines
    .map((line) => JSON.parse(line) as { audit?: boolean; event?: string })
    .filter((entry) => entry.audit === true)
    .map((entry) => entry.event);

describe('what back-channel logout writes to the log (ADR-0011 D6, D11)', () => {
  // Keycloak posts the back-channel call before it answers our own logout request.
  it('records a sign-out as a sign-out, not as a forced revocation', async () => {
    const s = await startAuthApp({ LOG_LEVEL: 'info' }, capture);
    const subject = 'sub-signs-out';
    s.identities.link(subject, [randomUUID()]);
    const browser = new Browser(s);
    await browser.signIn(subject);
    s.idp.onLogout = () => notify(s, s.idp.logoutToken({ sid: s.idp.issuedSids[0], sub: subject }));
    lines.length = 0;

    expect((await browser.csrf('POST', '/api/auth/logout')).statusCode).toBe(200);

    expect(auditEvents()).toEqual(['auth.logout']);
  });

  // ADR-0011 D11, amended: a valid token that ends nothing is logged, not audited.
  it('logs a valid token that ends no session, without an audit event', async () => {
    const s = await startAuthApp({ LOG_LEVEL: 'info' }, capture);

    expect((await notify(s, s.idp.logoutToken({ sid: 'kc-unknown' }))).statusCode).toBe(200);

    expect(auditEvents()).toEqual([]);
    expect(lines.join()).toContain('Back-channel logout token named no live session');
    expect(lines.join()).toContain('"by":"sid"');
  });

  it('records why a token was refused', async () => {
    const s = await startAuthApp({ LOG_LEVEL: 'info' }, capture);

    await notify(s, s.idp.logoutToken({ nonce: 'n' }));

    expect(auditEvents()).toEqual(['auth.backchannel.rejected']);
    expect(lines.join()).toContain('Back-channel logout token refused');
  });

  it.each([
    ['no token', '', 'malformed-request'],
    ['one over 8,192 characters', 'x'.repeat(8_193), 'malformed-request'],
    ['one of 8,192 characters', 'x'.repeat(8_192), 'malformed'],
  ])('logs a request with %s', async (_name, token, reason) => {
    const s = await startAuthApp({ LOG_LEVEL: 'info' }, capture);

    expect((await notify(s, token)).statusCode).toBe(400);

    expect(lines.join()).toContain(`"reason":"${reason}"`);
  });
});
