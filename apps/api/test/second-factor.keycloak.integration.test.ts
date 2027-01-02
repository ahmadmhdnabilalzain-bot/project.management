/**
 * The second factor at the sign-in, on a real Keycloak with the realm file a client installation
 * uses: the app's own OIDC client asks, a browser walks the pages, and the reset is the worker's
 * own client of the provider.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { HttpStatus } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { KeycloakOidcClient } from '../src/modules/auth-session/adapters/keycloak-oidc-client.js';
import { keycloakFactorAdmin } from '../src/modules/tenancy/second-factor/keycloak-factor-admin.js';
import {
  ADMIN_CLIENT_ID,
  type ClientRealm,
  type ProviderBrowser,
  type ProviderPage,
  type RealmUser,
  REDIRECT_URI,
  startClientRealm,
  totp,
  WEB_CLIENT_ID,
} from './support/second-factor-keycloak.js';

const START_MS = 240_000;
const CALL_MS = 10_000;
const LEEWAY_SECONDS = 30;
const VERIFIER_BYTES = 32;
/** Keycloak locks an account for a minute after two failures closer together than a second. */
const QUICK_FAILURE_MS = 1_100;
/** `<html … lang="ar">`, e.g. `<html class="a" lang="ar">`; not `lang="en"`. */
const ARABIC_PAGE = /<html[^>]*lang="ar"/;
/** `<html … dir="rtl">`, e.g. `<html dir="rtl">`; not `dir="ltr"`. */
const RIGHT_TO_LEFT = /<html[^>]*dir="rtl"/;

let realm: ClientRealm | undefined;
let client: KeycloakOidcClient;

const provider = (): ClientRealm => {
  if (realm === undefined) throw new Error('Keycloak did not start');
  return realm;
};

beforeAll(async () => {
  realm = await startClientRealm();
  client = new KeycloakOidcClient({
    issuer: realm.issuer,
    clientId: WEB_CLIENT_ID,
    clientSecret: realm.webKey,
    clockLeewaySeconds: LEEWAY_SECONDS,
  });
}, START_MS);

/** The provider tells the application after it has answered. */
const WAIT = { timeout: 15_000 };

afterAll(async () => {
  await realm?.stop();
});

interface Visit {
  readonly page: ProviderPage;
  /** The level of the sign-in this visit ended in. */
  acr(): Promise<string>;
}

/** Sends the browser to the provider as the app does: plainly, or asking for a level. */
async function visit(
  browser: ProviderBrowser,
  options: { level?: 'pm-mfa' | 'pm-password'; locale?: string; action?: string } = {},
) {
  const verifier = randomBytes(VERIFIER_BYTES).toString('base64url');
  const url = new URL(
    client.authorizationUrl({
      state: randomUUID(),
      nonce: randomUUID(),
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      redirectUri: REDIRECT_URI,
      reauthenticate: options.level === undefined ? undefined : { acr: options.level },
    }),
  );
  if (options.locale !== undefined) url.searchParams.set('ui_locales', options.locale);
  if (options.action !== undefined) url.searchParams.set('kc_action', options.action);

  const ending = (page: ProviderPage): Visit => ({
    page,
    async acr() {
      const { code } = page;
      if (code === null) throw new Error(`The sign-in is not over: ${page.formId ?? 'no form'}`);
      const tokens = await client.exchangeCode({
        code,
        codeVerifier: verifier,
        redirectUri: REDIRECT_URI,
      });
      const [, payload = ''] = tokens.idToken.split('.');
      return (JSON.parse(Buffer.from(payload, 'base64url').toString()) as { acr: string }).acr;
    },
  });
  const opened = ending(await browser.open(url.toString()));
  return {
    ...opened,
    async submit(page: ProviderPage, fields: Record<string, string>) {
      return ending(await browser.submit(page, fields));
    },
  };
}

const password = (user: RealmUser) => ({ username: user.username, password: user.password });

/** From the set-up page of a first factor to the end of the sign-in. */
async function enrol(browser: ProviderBrowser, setUp: ProviderPage) {
  const { totpSecret: secret = '' } = setUp.hiddenFields;
  const used = totp(secret);
  const codes = await browser.submit(setUp, {
    totp: used,
    totpSecret: secret,
    userLabel: 'phone',
  });
  const fields = codes.hiddenFields;
  const done = await browser.submit(codes, fields);
  return {
    secret,
    used,
    done,
    recoveryCodes: (fields['generatedRecoveryAuthnCodes'] ?? '').split(','),
    codesPage: codes,
  };
}

/** Six digits that are not the given code. */
const wrongCode = (right: string) => (right === '000000' ? '111111' : '000000');

/** A person whose authenticator is set up, through the pages. */
async function enrolled(username: string) {
  const user = await provider().addUser(username);
  const browser = provider().browser();
  const login = await visit(browser, { level: 'pm-mfa' });
  const setUp = await login.submit(login.page, password(user));
  const factor = await enrol(browser, setUp.page);
  return { user, browser, ...factor };
}

/** A sign-in that asks for the second factor, as far as the page that asks for the code. */
async function askedForCode(user: RealmUser, browser = provider().browser()) {
  const login = await visit(browser, { level: 'pm-mfa' });
  return { login, asked: await login.submit(login.page, password(user)) };
}

describe('the second factor at the sign-in', () => {
  it('is not asked of a sign-in that does not ask for it', async () => {
    const user = await provider().addUser('plain');

    const login = await visit(provider().browser());
    const done = await login.submit(login.page, password(user));

    expect(await done.acr()).toBe('pm-password');
  });

  it('leads a first use through setting up an authenticator and keeping recovery codes', async () => {
    const user = await provider().addUser('first');
    const browser = provider().browser();
    const signIn = await visit(browser);
    await signIn.submit(signIn.page, password(user));

    const stepUp = await visit(browser, { level: 'pm-mfa' });
    const setUp = await stepUp.submit(stepUp.page, password(user));
    expect(setUp.page.formId).toBe('kc-totp-settings-form');
    const { done, recoveryCodes, codesPage } = await enrol(browser, setUp.page);

    expect(codesPage.has('generatedRecoveryAuthnCodes')).toBe(true);
    expect(recoveryCodes.length).toBeGreaterThan(1);
    expect(done.location).toContain(`${REDIRECT_URI}?`);
    expect(await provider().credentialTypes(user.id)).toEqual([
      'otp',
      'password',
      'recovery-authn-codes',
    ]);
  });

  it('asks for the code afterwards, and refuses a wrong one and a used one', async () => {
    const { user, secret, used } = await enrolled('returning');
    const { login, asked } = await askedForCode(user);
    expect(asked.page.formId).toBe('kc-otp-login-form');
    expect(asked.page.code).toBeNull();

    const wrong = await login.submit(asked.page, { otp: wrongCode(used) });
    expect(wrong.page.code).toBeNull();
    await pause(QUICK_FAILURE_MS);
    const replayed = await login.submit(wrong.page, { otp: used });
    expect(replayed.page.code).toBeNull();

    const next = totp(secret, 1);
    const right = await login.submit(replayed.page, { otp: next });
    expect(await right.acr()).toBe('pm-mfa');

    await pause(QUICK_FAILURE_MS);
    const again = await askedForCode(user);
    const reused = await again.login.submit(again.asked.page, { otp: next });
    expect(reused.page.code).toBeNull();
    expect(reused.page.formId).toBe('kc-otp-login-form');
  });

  it('does not let a person change the address that notices go to', async () => {
    const user = await provider().addUser('address');
    const browser = provider().browser();
    const login = await visit(browser, { action: 'UPDATE_PROFILE' });
    const profile = await login.submit(login.page, password(user));
    expect(profile.page.has('firstName')).toBe(true);

    const answer = await login.submit(profile.page, {
      email: 'attacker@example.test',
      firstName: 'Changed',
      lastName: 'Person',
    });

    expect(answer.page.code).toBeNull();
    expect(await provider().person(user.id)).toMatchObject({ email: 'address@example.test' });
  });

  it('takes a recovery code in place of the authenticator, once', async () => {
    const { user, recoveryCodes } = await enrolled('recovering');
    const [code = ''] = recoveryCodes;
    const withRecoveryCode = async () => {
      const { login, asked } = await askedForCode(user);
      const choose = await login.submit(asked.page, { tryAnotherWay: 'on' });
      const prompt = await login.submit(choose.page, {
        authenticationExecution: choose.page.choice(/recovery/i),
      });
      return { login, prompt };
    };

    const first = await withRecoveryCode();
    const done = await first.login.submit(first.prompt.page, { recoveryCodeInput: code });
    expect(await done.acr()).toBe('pm-mfa');

    await pause(QUICK_FAILURE_MS);
    const second = await withRecoveryCode();
    const reused = await second.login.submit(second.prompt.page, { recoveryCodeInput: code });
    expect(reused.page.code).toBeNull();
  });

  it('locks the account for a while after wrong codes in quick succession', async () => {
    const { user, secret, used } = await enrolled('guessed');
    const { login, asked } = await askedForCode(user);

    const first = await login.submit(asked.page, { otp: wrongCode(used) });
    const second = await login.submit(first.page, { otp: wrongCode(used) });
    const right = await login.submit(second.page, { otp: totp(secret, 1) });

    expect(right.page.code).toBeNull();
  });

  it('asks again for the code at every step-up, and never raises a password session', async () => {
    const { user, secret, browser } = await enrolled('twice');

    const plain = await visit(browser);
    expect(await plain.acr()).toBe('pm-password');

    const stepUp = await visit(browser, { level: 'pm-mfa' });
    const asked = await stepUp.submit(stepUp.page, password(user));
    expect(asked.page.formId).toBe('kc-otp-login-form');
    const done = await stepUp.submit(asked.page, { otp: totp(secret, 1) });
    expect(await done.acr()).toBe('pm-mfa');
  });

  it("shows its pages in the app's theme, in Arabic from right to left", async () => {
    const { user } = await enrolled('arabic');

    const login = await visit(provider().browser(), { level: 'pm-mfa', locale: 'ar' });
    const asked = await login.submit(login.page, password(user));
    const newcomer = await provider().addUser('arabic-new');
    const first = await visit(provider().browser(), { level: 'pm-mfa', locale: 'ar' });
    const setUp = await first.submit(first.page, password(newcomer));

    [asked.page, setUp.page].forEach(({ html }) => {
      expect(html).toContain('css/mubinflow.css');
      expect(html).toMatch(ARABIC_PAGE);
      expect(html).toMatch(RIGHT_TO_LEFT);
    });
  });
});

describe('a lost factor', () => {
  const admin = () =>
    keycloakFactorAdmin({
      issuer: provider().issuer,
      url: provider().url,
      realm: provider().realm,
      clientId: ADMIN_CLIENT_ID,
      clientSecret: provider().adminKey,
    });

  const everything = (found: readonly string[]) => Promise.resolve(found);

  it('is taken away with its codes and sessions, and set up anew at the next step-up', async () => {
    const { user, secret, browser } = await enrolled('lost');

    await admin().resetSecondFactor(user.id, AbortSignal.timeout(CALL_MS), everything);

    expect(await provider().credentialTypes(user.id)).toEqual(['password']);
    // The application is told to end the person's session (ADR-0011 D6).
    await vi.waitFor(() => {
      expect(provider().loggedOut()).toContain(user.id);
    }, WAIT);
    // The session that was open is gone: the same browser is asked to sign in.
    const login = await visit(browser);
    expect(login.page.code).toBeNull();
    expect(login.page.has('password')).toBe(true);
    const stepUp = await visit(provider().browser(), { level: 'pm-mfa' });
    const setUp = await stepUp.submit(stepUp.page, password(user));
    expect(setUp.page.formId).toBe('kc-totp-settings-form');
    expect(setUp.page.hiddenFields['totpSecret']).not.toBe(secret);
  });

  it('is nothing to take from a person who has none, and unknown people are said to be so', async () => {
    const user = await provider().addUser('none');

    await admin().resetSecondFactor(user.id, AbortSignal.timeout(CALL_MS), everything);

    expect(await provider().credentialTypes(user.id)).toEqual(['password']);
    await expect(
      admin().resetSecondFactor(randomUUID(), AbortSignal.timeout(CALL_MS), everything),
    ).rejects.toThrow('RESET_PERSON_UNKNOWN');
  });

  it("is taken by a client that reaches the realm's people and nothing else", async () => {
    const granted = await fetch(`${provider().issuer}/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: ADMIN_CLIENT_ID,
        client_secret: provider().adminKey,
      }),
    });
    const { access_token: token } = (await granted.json()) as { access_token: string };
    const authorization = { authorization: `Bearer ${token}` };
    const base = `${provider().url}/admin/realms/${provider().realm}`;

    const clients = await fetch(`${base}/clients`, { headers: authorization });
    const flows = await fetch(`${base}/authentication/flows`, { headers: authorization });

    expect([clients.status, flows.status]).toEqual([HttpStatus.FORBIDDEN, HttpStatus.FORBIDDEN]);
  });
});
