# 0011. Browser session model: backend-for-frontend with server-side sessions

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session (records threat-model decision D-03; the leader's rulings are listed in Context)

## Context

The web app (`apps/web`, PR #23) is an OIDC public client. It uses `oidc-client-ts` and `react-oidc-context`, and keeps the access, refresh and ID tokens in browser memory. Any script that runs in the page, such as a stored-XSS payload or a compromised dependency, can read those tokens and use them from anywhere. The IETF draft "OAuth 2.0 for Browser-Based Applications" (draft-ietf-oauth-browser-based-apps-27, 6 July 2026, still an Internet-Draft, not an RFC) describes exactly this threat in its section 5, and ASVS v5.0.0-10.1.1 asks that, with a backend-for-frontend (BFF), tokens "shall only be accessible for the backend".

The threat model (`docs/security/threat-model.md`) rates T-01 (stolen token or hijacked session), T-10 (browser attacks including token theft and CSRF) and T-11 (identity federation) as high-impact. Decision D-03 there says: use a BFF with an HttpOnly, `__Host-` session cookie for the web app and keep bearer tokens for mobile and API keys. D-02 accepts, for R1, that tokens are not sender-constrained (no DPoP or mTLS) and relies on 5-minute access tokens, refresh rotation with reuse detection, and step-up. ADR-0004 currently says "the API validates JWTs", which is true only for mobile and integrations once this ADR is accepted.

Fixed inputs from the leader:

- The web app uses a BFF. Mobile (Expo, R2) and machine integrations keep bearer tokens.
- The web app and the API share **one origin** in every environment. In dev the Vite proxy forwards `/api`. In AWS (ADR-0009) the ALB sends `/api/*` to the API service and everything else to the static web container.
- Valkey is already in the stack (ADR-0004) and runs with `noeviction` for BullMQ. This is a BullMQ requirement: its documentation says it "cannot work properly if Redis evicts keys arbitrarily" and that `noeviction` is the only safe policy.
- The API is a NestJS modular monolith (ADR-0004). The BFF is therefore a module of the API (`auth-session`), not a separate service.

Requirements this must satisfy (spec 01 is `docs/product/modules/01-platform-core.md`):

- **Spec 01 "Non-functional requirements" table (NFR table), "Security / Session":** idle timeout 30 minutes (web), refresh-token rotation, device list with revoke. "Security / Authentication": MFA available to all, required for admin roles.
- **Spec 01 R-21:** role and ABAC changes take effect within 60 seconds, including cached sessions.
- **Spec 01 §10, U-14:** re-authentication (password or MFA) before signing.
- **Spec 01 §7 rule 10 and §13 question 4:** ASVS 5.0.0 Level 2 platform-wide, Level 3 for authentication and session management (decided by the leader).
- **Threat model:** ST-14 (stale `auth_time` is refused for step-up actions) and ST-04.

The brief for this ADR cited "R-20 to R-36, AC-25 and AC-26" of spec 01 as the session numbers. Those are not session rules (R-25 and AC-26 are about signature invalidation). The session numbers are in the NFR table and U-14 above, so this ADR cites those. Spec 01 defines **no absolute session lifetime and no step-up window**, so D5 proposes them as technical defaults.

If nothing is decided, `apps/web/src/features/auth` keeps long-lived refresh tokens reachable by any script in the page, and T-01 and T-10 stay at "Medium until D-02 and D-03 are settled".

## Decision

The API gets an **auth-session module** that acts as a **confidential OpenID Connect client** of Keycloak (authorization code flow with PKCE) and keeps the resulting tokens **on the server only**. The browser holds one opaque, HttpOnly session cookie. The SPA never sees a token. Mobile and integrations are untouched: they send `Authorization: Bearer` and are validated as before.

Notation: `{origin}` is the single public origin of the environment, held in one validated config value (`PUBLIC_ORIGIN`). ASVS IDs are written `v5.0.0-x.y.z`.

### D1. The flow and endpoints

All endpoints live under `/api/auth`.

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/auth/login?return_to=` | GET (navigation) | Start login. Creates a login transaction and redirects (302) to Keycloak. Creates no session. |
| `/api/auth/callback` | GET (navigation, from Keycloak) | Validate the response, exchange the code, create the session, redirect to the validated `return_to`. |
| `/api/auth/session` | GET (fetch) | Report session state to the SPA. Returns `200 {authenticated:false}` or `200 {authenticated:true, user, idleExpiresAt, absoluteExpiresAt, acr, authTime}`. Never returns tokens. |
| `/api/auth/logout` | POST (fetch) | Destroy the session and return the Keycloak end-session URL (D6). |
| `/api/auth/step-up?acr=&return_to=` | GET (navigation) | Re-authenticate at a higher level or more recently (D5). |
| `/api/auth/backchannel-logout` | POST (Keycloak to API) | Keycloak back-channel logout (D6). Not for browsers. |

**Login start.** The module generates `state` (256-bit random), `nonce` (256-bit random) and a PKCE `code_verifier` (random, 43 to 128 characters, S256 challenge). It stores them in a **login transaction** record in Valkey: key `pm:tx:<sha256(txId)>`, TTL 600 seconds, holding `state`, `nonce`, `codeVerifier`, `returnTo`, and for step-up the expected `sub` and requested `acr`. It sets a transaction cookie `__Host-pm_tx` (opaque 256-bit id, `HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=600`, no `Domain`). The cookie binds the transaction to this browser. The redirect carries `response_type=code`, `client_id`, `redirect_uri={origin}/api/auth/callback`, `scope=openid` (no `offline_access`), `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`.

`return_to` is accepted only as a same-origin path (starts with `/`, not `//`, no backslash, length at most 2,048) and is otherwise replaced with `/`. This closes open redirect (T-10).

**Callback.** In this order, any failure ends the transaction and redirects to `/login-failed?code=<stable code>`, never to Keycloak again (no loop):

1. Read the `__Host-pm_tx` cookie, load and **delete** the transaction (single use). Missing or expired gives `LOGIN_TRANSACTION_INVALID`.
2. Compare the `state` query value to the stored value in constant time (v5.0.0-10.1.2, 10.2.1). If Keycloak returned `error`, log it and fail without exchanging anything.
3. Exchange the code at the token endpoint over the back channel with **client authentication** and the `code_verifier` (v5.0.0-10.4.10, 10.4.6). Explicit timeout, no retry of the code exchange (codes are single use, v5.0.0-10.4.2).
4. Validate the ID token: signature against the JWKS of the pinned issuer (key source fixed in config, never taken from the token, v5.0.0-9.1.3), algorithm allow-list (`RS256` only, Keycloak's default), `iss` equals the configured issuer, `aud` equals `client_id` (v5.0.0-10.5.4), `exp`, and `nonce` equals the stored value (v5.0.0-10.5.1).
5. Identify the user by **(`iss`, `sub`)** and never by email (v5.0.0-10.5.2, T-11 control 1), mapping it to the internal `user.id`. An identity with no internal user is refused with `IDENTITY_NOT_LINKED`; the module does not create users.
6. Read `acr` and `auth_time` from the ID token (v5.0.0-6.8.4). For a step-up transaction, the `sub` must equal the expected `sub`, otherwise refuse (a different person cannot step up another person's session).
7. **Mint a new session id** (D2), destroy any session the request's old cookie pointed to, store the session, set the session cookie, delete the transaction cookie, redirect to `returnTo`.

Keycloak is the only authorization server, so the mix-up defence of v5.0.0-10.2.2 does not apply. The issuer is still checked in step 4.

**Why.** This is the confidential-client BFF of the IETF draft section 6.1, which says the BFF "MUST act as a confidential client" and "MUST use the OAuth 2.0 Authorization Code grant". Making navigation endpoints standard server-side OIDC flows is also the draft's preferred shape (it notes that returning the authorization URI to the SPA "requires a custom implementation"). The transaction cookie is `SameSite=Lax` because the callback is a cross-site top-level navigation from Keycloak, and a Strict cookie would not be sent (see D3).

**Rejected.** The SPA starting the flow and the API exchanging the code (a split flow): it leaves `state` and the PKCE verifier in the browser and gains nothing. A catch-all `/api/auth/*` that the SPA can drive with `fetch`: the login redirect must be a navigation because Keycloak's pages are not CORS-enabled.

### D2. Token storage: server-side in Valkey

- **Session id.** 256 bits from the platform CSPRNG, base64url, placed only in the cookie. This exceeds the 128-bit minimum of v5.0.0-7.2.3. Valkey keys use `sha256(sessionId)`, so a Valkey dump or a log of keys is not a set of usable session ids.
- **Record** at `pm:sess:<hash>`: `v` (schema version), `userId`, `iss`, `sub`, `kcSid` (Keycloak session id from the ID token `sid`), `createdAt`, `lastSeenAt`, `absoluteExpiresAt`, `authTime`, `acr`, `rev` (integer for compare-and-set), `nextRevalidateAt`, `refreshToken` and `idToken` (both encrypted, below). The access token is **not stored**: the API authorizes by session and database (ADR-0005), and the refresh grant is used to prove the Keycloak session is still alive (D5). If a later feature must call another resource server for the user, that change adds the access token to the record and updates this ADR.
- **Indexes** (so revocation is O(1) and complete): `pm:kcsid:<sha256(iss|sid)>` to the session hash, and `pm:usess:<sha256(iss|sub)>` as a set of that user's session hashes. They carry the same TTL and are removed with the session.
- **Encryption at rest.** `refreshToken` and `idToken` are encrypted in the application with AES-256-GCM, a fresh 96-bit IV per write, and the session hash as additional authenticated data, so a ciphertext cannot be moved to another record. The key is a **data key from a dedicated KMS key `session-tokens`** (ADR-0009 lists KMS in `me-central-1`), fetched with `GenerateDataKey` at start-up and held in memory only. The record stores the key id `kid`. A rotated key is kept for decryption for 24 hours, longer than the 12-hour absolute lifetime. D-07 per-tenant data keys do **not** apply, because a session belongs to a user and never to a tenant (D7); using a per-tenant key would force a tenant choice at login. The key is separate from the field-encryption key (ADR-0005) so that compromising one purpose does not expose the other. In transit and on disk, Valkey also uses TLS and encryption at rest where the platform supports it (ElastiCache support in `me-central-1` is **UNVERIFIED**, see ADR-0009).
- **TTL.** Each session key is written with `PEXPIREAT` set to `min(absoluteExpiresAt, now + idle)` and is pushed forward on activity but never past `absoluteExpiresAt` (D5). Expiry is therefore enforced by Valkey even if application code has a bug, and the application also checks both limits on every request.
- **Eviction.** Sessions share the existing Valkey instance with BullMQ, which already requires `maxmemory-policy noeviction` and AOF persistence. Sessions are therefore **never silently evicted**. Instead, when memory is exhausted a write fails: login returns `503 SESSION_STORE_UNAVAILABLE`, which is logged at `error`, raises an alert, and is **not** treated as anonymous or as an invalid session. Capacity planning input (assumption, not a measurement): 5,000 concurrent users (spec 01 scale row) at about 4 KB per record is about 20 MB, so session storage is small next to the queues. All keys use the `pm:` prefix and a typed key builder (T-17 rule against raw string keys).
- **Valkey outage.** A failed read returns `503 SESSION_STORE_UNAVAILABLE`. The module never falls back to "no session" or to stateless acceptance.

**Why.** The IETF draft says server-side sessions give "a great level of control over active sessions, along with the possibility to revoke any session at will", and recommends them "only in small-scale scenarios" because of scalability costs. Our scale is 20,000 named users, a Valkey lookup per request is a single round trip, and ADR-0009 already pays for Valkey with replication.

**Rejected.** (a) A **client-side (cookie-borne) session** holding the tokens: refresh and ID tokens exceed the 4,096-byte name-plus-value limit (v5.0.0-3.3.5, L3) and a stolen cookie cannot be revoked server-side. (b) **PostgreSQL** as the session store: every request would add a write to the system of record, and the table would have to pass the RLS fitness test (ST-01) even though it holds no tenant data. (c) **A separate Valkey instance**: more infrastructure than the volume justifies; revisit if capacity monitoring shows contention with queues.

### D3. The cookie

`__Host-pm_sid=<sessionId>; Path=/; Secure; HttpOnly; SameSite=Strict`, with **no `Domain`** attribute and **no `Max-Age` or `Expires`** (a browser session cookie, though the server enforces the lifetimes of D5). This meets v5.0.0-3.3.1, 3.3.3 and 3.3.4. The `__Host-` prefix makes browsers reject the cookie unless it is `Secure`, has `Path=/` and has no `Domain`, so a sibling subdomain cannot set or overwrite it (the draft's reason for the prefix). The session id appears in no other channel: never in a URL, a response body, a log or a header other than `Set-Cookie` and `Cookie`.

The IETF draft section 6.1.3.2 recommends the `__Host-Http-` prefix, from the layered-cookies draft. This ADR uses plain `__Host-` as the leader ruled, because `__Host-Http-` is a draft and browser support is **UNVERIFIED**. HttpOnly gives the same JavaScript protection. Revisit when `__Host-Http-` has shipped in all supported browsers.

**SameSite=Strict.** Choice and reasoning:

- The IETF draft says the BFF SHOULD use `SameSite=Strict`.
- **OIDC callback.** The callback is a cross-site top-level navigation from Keycloak, so no cookie of ours that is Strict is sent on it. That is fine: the callback needs only the transaction cookie, which is `SameSite=Lax` (D1) and short-lived, and it needs no session cookie, because it creates the session.
- **Deep links from emails** (notifications link to records). A click on an email link is a cross-site top-level navigation, so the browser does not send `__Host-pm_sid` on that first document request. This is harmless because the document request is served by the static web container, which needs no authentication. The SPA then loads and calls `/api/auth/session` from same-site script, and the browser **does** send the Strict cookie on that request. The user lands on the linked record with no extra login. The only visible effect is that the SPA, not the server, decides between showing the record and showing sign-in.
- Browser behaviour for a redirect chain that begins cross-site (Keycloak, then callback, then `/`) is **UNVERIFIED** in detail across browsers. It does not matter for correctness, because no step of the chain after the callback depends on the session cookie. A Playwright test covers it (see the tests in Consequences).

**Rejected.** `SameSite=Lax`: it would send the cookie on cross-site top-level GET navigations, and would make D4's CSRF defence rest on method discipline (v5.0.0-3.5.3) alone for those requests. Strict costs nothing here, because the document request never needs the cookie.

### D4. CSRF defence for state-changing requests

For any request authenticated by the session cookie whose method is not `GET`, `HEAD` or `OPTIONS`, the guard requires **all** of:

1. The static request header `X-PM-CSRF: 1`. A cross-origin request that carries a custom header needs a CORS preflight, which the API never approves, so a forged request from another origin does not reach the handler (v5.0.0-3.5.1, 3.5.2). The web app's one API client adds the header to every non-safe request.
2. `Origin` equal to `{origin}` by exact comparison. If `Origin` is missing, `Sec-Fetch-Site` must be `same-origin`. If both are missing, reject.
3. If `Sec-Fetch-Site` is present, it must be `same-origin`.

A failure returns `403` with Problem Details code `CSRF_REJECTED`, logged at `warn` with the reason (`missing-header`, `bad-origin`, `bad-fetch-site`). The API emits **no CORS response headers** for cookie-authenticated routes and never `Access-Control-Allow-Credentials`. Safe methods never change state (v5.0.0-3.5.3), enforced by a route-metadata test. Because `SameSite=Strict` (D3) already keeps the cookie off cross-site requests, this gives three independent layers.

Bearer-authenticated requests are **not** subject to this check. A browser cannot attach an `Authorization` header to a cross-site request without CORS approval, so there is no ambient credential to forge (see D8).

**Why this over the alternative.** A required custom header plus Origin check is what the IETF draft section 6.1.3.3.2 recommends for a BFF on the same origin ("the BFF SHOULD require ... a custom request header"). It needs no token endpoint and no extra state.

**Rejected.** A synchronizer or double-submit token: the draft calls it "not necessarily recommended over the CORS approach" and it adds a token endpoint, a second cookie and client plumbing for every form. Reconsider only if a requirement forces cross-origin cookie requests, such as embedding.

### D5. Lifetimes, token refresh and step-up

| Setting | Value | Where enforced | Basis |
| --- | --- | --- | --- |
| Idle timeout | 30 minutes | BFF (Valkey TTL and check), Keycloak SSO Session Idle 30 minutes | Spec 01 NFR "Session" (web); v5.0.0-7.3.1 |
| Absolute lifetime | 12 hours | BFF and Keycloak SSO Session Max 12 hours | **Proposed here.** Spec 01 gives none; v5.0.0-7.3.2 and 7.1.1 require one to be documented. A site working day, with re-authentication each day. Configurable per environment. |
| Access token lifetime | 5 minutes | Keycloak | D-02 |
| Refresh | Rotation on, reuse detected | Keycloak and BFF | Spec 01 NFR; v5.0.0-10.4.8 |
| Step-up window | 5 minutes since `auth_time` | API guard | **Proposed here.** U-14 requires re-authentication before signing without a number. Configurable per action. |

All durations are configuration values validated at start-up, with these defaults. v5.0.0-7.1.1 requires the numbers and their justification to be documented, and this table is that record.

**Idle.** `lastSeenAt` and the Valkey TTL are extended when a request arrives, but the write happens at most once per 60 seconds per session, to bound write load. Keycloak's SSO idle timeout equals the BFF's on purpose: if Keycloak's were longer, a user whose BFF session had idled out could sign back in silently with the Keycloak cookie, which defeats the idle timeout (v5.0.0-7.6.1). Keycloak adds a grace window to its idle timeout (its documentation says so), so the BFF is the authority, and Keycloak's setting is a ceiling.

**Absolute.** `absoluteExpiresAt = createdAt + 12 hours` is fixed at login and never extended, including by step-up (a step-up replaces the session, but keeps the original `createdAt`, so step-up cannot be used to stay logged in beyond 12 hours).

**Refresh and revalidation.** The BFF calls Keycloak's token endpoint with the refresh token (client-authenticated) whenever `now >= nextRevalidateAt`, set to the access token's expiry minus 30 seconds, about every 4.5 minutes of activity. A successful refresh rotates the refresh token, which the BFF stores with a compare-and-set on `rev`. Three rules make reuse impossible from our side and make theft visible:

- Refresh runs **single-flight per session** (a Valkey lock `pm:lock:<hash>` with a 10-second TTL), so two concurrent requests never present the same refresh token.
- `invalid_grant` from Keycloak means the refresh token is expired, revoked or replayed. The BFF destroys the session and returns `401 SESSION_EXPIRED`. It never retries with the old token.
- A refresh that fails for any other reason (timeout, 5xx) returns `503 IDENTITY_PROVIDER_UNAVAILABLE` once the access token's expiry has passed, and the session is kept. See the negative consequence below.

This refresh is the "heartbeat" that proves the Keycloak session is alive. Role and permission changes do not depend on it, because the API reads roles and attributes from the database on every request through the policy service (ADR-0005), which is how spec 01 R-21 (60 seconds) is met. Revocation of the Keycloak session itself reaches the API **immediately** by back-channel logout (D6) and at the latest at the next heartbeat, within about 5 minutes. Whether Keycloak sends a back-channel logout when an administrator disables a user or terminates a session in its console is **UNVERIFIED** (its documentation describes the logout token for logout requests through `end_session_endpoint`). The 5-minute heartbeat bounds the exposure either way.

**Refresh-token reuse detection** (v5.0.0-10.4.8 and D-02): the realm sets "Revoke Refresh Token" on, which Keycloak's documentation describes as revoking the used token and issuing a new one. How Keycloak reacts when an already used token is presented (for example, whether it also ends the user session) is **UNVERIFIED** in the Administration Guide (the settings page does not describe it). Our own single-flight rule and the `invalid_grant` handling do not depend on it, and a Keycloak integration test (below) asserts the behaviour on the pinned version, 26.8.2.

**Step-up (`acr`).** Realm "ACR to LoA mapping": `pm-password` is level 1, `pm-mfa` is level 2 (Keycloak documents ACR-to-LoA mapping and the Level of Authentication condition for step-up flows, and says the client should check `acr` in the token itself). Endpoints that need a stronger or fresher authentication declare it in their policy metadata: `stepUp: { minAcr: 'pm-mfa', maxAuthAgeSeconds: 300 }`. The guard checks the session's `acr` and `authTime` (v5.0.0-6.8.4, 10.3.4, 7.5.3). If they do not satisfy the policy, it returns `401` Problem Details `STEP_UP_REQUIRED` with extension members `acr` and `maxAge`. The SPA then navigates to `/api/auth/step-up?acr=pm-mfa&return_to=...`, which starts a login transaction (D1) with `acr_values`, `max_age` and the expected `sub`. On callback the session id is **rotated again** (v5.0.0-7.2.4 includes re-authentication), `acr` and `authTime` are replaced, and the user returns to the page to repeat the action. The server never replays the original request, because a replay of a signature or approval would defeat the point of asking. The values come only from a validated ID token, never from the request.

**Rejected.** (a) Sliding absolute lifetime, which makes the session immortal while used. (b) The BFF holding `offline_access` tokens: they outlive Keycloak SSO sessions and defeat idle timeout. (c) Step-up through `prompt=login` always: it forces a password prompt even when the user authenticated 10 seconds ago.

### D6. Logout

1. **Local destroy.** `POST /api/auth/logout` (CSRF-protected, D4) reads the session, builds the end-session URL (below), deletes `pm:sess:*`, the `kcsid` entry and the `usess` membership, clears the cookie (`Set-Cookie` expiry in the past with the same attributes), and sends `Clear-Site-Data: "cache", "storage"` (threat-model T-10 and T-17: clear client state). The response is `200 {redirectTo}`. A second logout with no session also returns 200 (idempotent). After this, the old cookie value is useless (v5.0.0-7.4.1).
2. **RP-initiated logout at Keycloak.** `redirectTo` is Keycloak's `end_session_endpoint` with `id_token_hint` (from the record), `client_id`, `post_logout_redirect_uri={origin}/` and a `state`. The SPA navigates to it. The `id_token_hint` is what lets Keycloak log out without a confirmation page and protects against forced logout (v5.0.0-10.6.2; OIDC RP-Initiated Logout 1.0 makes the hint RECOMMENDED). The post-logout URI is registered exactly in the realm.
3. **Back-channel logout.** Keycloak POSTs a `logout_token` to `/api/auth/backchannel-logout` when a session ends at Keycloak. The handler verifies all of the following (v5.0.0-10.5.5; OIDC Back-Channel Logout 1.0): JWS signature against the pinned JWKS, `iss`, `aud` equals the client id, header `typ` is `logout+jwt`, the `events` claim contains the member `http://schemas.openid.net/event/backchannel-logout`, there is **no `nonce` claim**, `iat` is within 120 seconds, and the `jti` has not been seen (stored with `SET NX` for 5 minutes). If there is a `sid`, it deletes the matching session through the `kcsid` index. With only a `sub`, it deletes every session of that (`iss`,`sub`) through the `usess` set. It answers `200` with `Cache-Control: no-store`, and `400` for any invalid token, without saying which check failed. Unknown sessions are a `200` (the logout may have been done already by step 1). The endpoint takes no cookie and no CSRF header, because Keycloak is not a browser.

   The endpoint must not be a public attack surface. Keycloak calls it by the **internal service address**, and the ALB has a fixed `404` rule for this exact path from the internet. Token verification is still the primary control, and the endpoint is rate-limited.

**Rejected.** (a) Logout as a plain `GET` navigation: any page could embed it and log users out (the forced-logout problem of v5.0.0-10.6.2 and 10.5.5). (b) Local destroy only, without ending the Keycloak session: the next login would succeed silently through the Keycloak cookie, and a shared site tablet would stay signed in at the identity provider. (c) Front-channel logout: depends on a browser iframe, which third-party-cookie restrictions break.

### D7. Multi-tenancy: the session binds a user, never a tenant

The session record holds `userId` and the identity (`iss`, `sub`). It has no `tenantId`, no role list and no permission cache. A person with memberships in several companies (ADR-0005: users are global identities) is signed in once, and each request names its tenant context:

1. **Project-scoped route** (`/api/projects/:projectId/...`): the module resolves the project, takes its **host tenant**, checks the caller's membership of that project (including guest participants, who act inside the host tenant for that project only), and then calls `withTenant`. The client never supplies a tenant.
2. **Tenant-scoped route** (tenant administration, billing, portfolio): the client sends `X-PM-Tenant: <tenant id>`. The API checks that the user has an active membership in that tenant and rejects it otherwise (`403 TENANT_NOT_ALLOWED`).
3. **User-scoped route** (profile, list my tenants, session info): no tenant context is set and tenant tables are not reachable.

If both a project and a header are present and they disagree, the request is rejected (`400 TENANT_CONTEXT_MISMATCH`), not resolved in favour of either. Membership and permissions are always evaluated by the policy service per request, never copied into the session (so a removed membership works on the next request, R-21). The "last used tenant" preference is a UI convenience stored client-side or as a user setting. It never grants access. The tenant id of every request is written to the log and the audit trail, together with `sidHash`, the first 8 hex characters of `sha256(sessionId)`, for troubleshooting without exposing the id.

**Rejected.** Tenant stored in the session: it makes tenant switching a session mutation, lets a stale session keep a removed tenant, and breaks the multi-company user who has two tabs open on two companies.

### D8. One guard, two credential paths, no confusion

A single global `AuthGuard` (deny by default, ADR-0005) picks exactly one strategy per request:

| Request has | Strategy | Notes |
| --- | --- | --- |
| `Authorization` header, scheme `Bearer` | Bearer only | The session cookie is **not read**. No CSRF check applies. |
| `Authorization` header, any other scheme or malformed | Reject `401` | Never falls through to the cookie. |
| No `Authorization`, cookie `__Host-pm_sid` | Session | CSRF checks (D4), idle and absolute checks, revalidation (D5). |
| Neither | Anonymous | Only routes marked `@Public()`. Otherwise `401`. |

The bearer path validates signature, `iss`, `exp` and the algorithm allow-list (v5.0.0-9.1.1, 9.1.2) and requires `aud` to contain `pm-api` (v5.0.0-10.3.1). It accepts only tokens whose `azp` is in an allow-list of bearer clients (`pm-mobile` in R2, integration clients) and **rejects `azp=pm-web`**. The realm adds the `pm-api` audience mapper only to bearer clients (D9). A token minted for the BFF is therefore useless as a bearer token even if it leaked.

The result is a discriminated union, so no handler can ask "which header was it?":

```ts
type AuthPrincipal =
  | { kind: 'session'; userId: UserId; sessionRef: SessionRef; acr: string; authTime: Date }
  | { kind: 'bearer'; userId: UserId; clientId: string; acr: string; authTime: Date };
```

API keys (spec 01 R-30) stay a separate strategy, unchanged by this ADR. Handlers receive only the principal, never the cookie or the header. Policy evaluation, step-up checks and audit entries record `kind`. Tests prove the separation (see Consequences): a request with a valid cookie and a valid bearer token for a different user acts as the bearer's user and ignores the cookie; `Bearer garbage` plus a valid cookie is `401`; a cookie-only `POST` without the CSRF header is `403`.

**Rejected.** (a) Accepting either credential with "first match wins" based on cookie presence: a browser always sends the cookie, so a bearer request could be attributed to the cookie's user. (b) Merging both into one `request.user` object with optional fields: it hides which control (CSRF, step-up source) applies.

### D9. Keycloak realm changes

`pm-web` becomes a confidential client. Realm-as-code (T-11 control 4) changes:

| Setting | New value |
| --- | --- |
| `publicClient` | `false` (client authentication on, authenticator "client secret") |
| `standardFlowEnabled` | `true` |
| `implicitFlowEnabled`, `directAccessGrantsEnabled`, `serviceAccountsEnabled` | `false` (v5.0.0-10.4.4, 10.6.1) |
| PKCE | `pkce.code.challenge.method = S256` (PKCE is used even though the client is confidential, v5.0.0-10.4.6) |
| `redirectUris` | exactly `{origin}/api/auth/callback`; no wildcard (v5.0.0-10.4.1) |
| `post.logout.redirect.uris` | exactly `{origin}/` |
| `webOrigins` | empty (all token calls are server to server, so no CORS) |
| Back-channel logout | URL `http://<internal-api-host>/api/auth/backchannel-logout`, "session required" on, revoke offline sessions off; front-channel logout off |
| `accessTokenLifespan` | 300 seconds |
| SSO Session Idle / Max | 1,800 / 43,200 seconds (D5) |
| Refresh | "Revoke Refresh Token" on, "Refresh Token Max Reuse" 0 |
| ACR to LoA | `pm-password` = 1, `pm-mfa` = 2 |
| Audience | the `pm-api` audience mapper is **not** added to `pm-web`; it is added to bearer clients only |

The realm field names above are written from the Keycloak admin console labels and must be confirmed against an export of the pinned image (26.8.2): **UNVERIFIED**.

**Client credential.** The secret lives in **AWS Secrets Manager** (`pm/<env>/keycloak/pm-web-client`), injected into the API task as `OIDC_CLIENT_SECRET` like every other secret (ADR-0009), and set in Keycloak from the same secret by the realm pipeline. It is read only by the config module, validated at start-up (fail fast, Std §3), redacted by the logger, and rotated on any suspected leak. **Dev:** the realm import contains the placeholder `${PM_WEB_CLIENT_SECRET}`. Keycloak's import documentation confirms that placeholders resolve from environment variables, and `.env.example` supplies a clearly dev-only value. The real value never appears in the repository (this repository is public).

**Accepted deviation.** ASVS v5.0.0-10.4.16 (L3) wants strong client authentication based on public-key cryptography (for example `private_key_jwt` or mTLS) for a confidential client. A shared client secret does not meet it. This is recorded next to D-02 as an accepted L3 deviation for R1. The upgrade path is Keycloak's "Signed JWT" client authenticator with a key in KMS, which changes only the token-endpoint call in the module.

**Rejected.** Keeping `pm-web` public with PKCE and a cookie wrapper: no client authentication means that anyone who steals an authorization code and its verifier can redeem it, and v5.0.0-10.4.10 asks for authenticated back-channel requests.

### D10. Required changes

See the table in Consequences.

## Alternatives considered

Per-decision rejected options are given inside D1 to D9. These are the architecture-level options.

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Tokens in SPA memory (today: `oidc-client-ts`, public client) | No server state; smallest change | Any script in the page can read or use the refresh token (IETF draft section 5); fails v5.0.0-10.1.1; T-01 and T-10 stay open | The threat model made D-03 for this reason |
| Token-mediating backend (draft section 6.2): backend does the code flow and hands the **access token** to the SPA | SPA calls the API with bearer tokens; no cookie CSRF | Access tokens still live in JavaScript, so a script can steal and use them | v5.0.0-10.1.1 prefers tokens never reach the browser |
| BFF with client-side (encrypted cookie) session | No Valkey read; scales without state | Cookie size limit (v5.0.0-3.3.5); a stolen cookie cannot be revoked; logout and back-channel logout cannot invalidate it | See D2 |
| A separate BFF service or proxy (for example an OAuth2 proxy) | Reuses a product; isolates the code | One more service to run and secure for a small team; session and tenant logic would still need an API integration | ADR-0004 keeps the number of moving parts low |
| BFF plus DPoP or mTLS now (sender-constrained tokens) | Meets v5.0.0-10.3.5 and 10.4.14 (L3) | Complexity for Expo and the SPA; the BFF keeps tokens server-side so the browser gap is already closed | D-02: accepted R1 deviation, revisit at R2 mobile |

## Consequences

- **Positive:**
  - No OAuth token is reachable from browser JavaScript, so XSS can no longer exfiltrate a long-lived credential (T-01, T-10).
  - Revocation is immediate and complete: logout, back-channel logout and admin kill all delete a Valkey key.
  - The SPA gets simpler: it has no OIDC library, no silent renew and no token handling.
  - A single guard with a typed principal makes the credential path explicit and testable.
- **Negative:**
  - The API now holds user credentials at rest, so Valkey and the `session-tokens` KMS key become high-value assets (T-16, T-17 extend to session keys).
  - Every web request costs a Valkey read, and every active user costs a Keycloak refresh about every 5 minutes. At 5,000 concurrent users that is roughly 17 token calls per second (5,000 users every 300 seconds, an upper bound that assumes every user is active all the time).
  - **Keycloak becomes an availability dependency for web users**: once an access token is past its expiry and Keycloak is unreachable, the API returns `503` (D5). We chose fail-closed over a grace period, so as not to hold sessions open that Keycloak may already have revoked.
  - Back-channel logout needs a route from Keycloak to the API, and a rule that hides it from the internet.
  - Strict cookies mean the first document load from an email link is unauthenticated, and the SPA decides what to show (D3).
  - The API must serve under `/api` itself (see Required changes) so that the ALB needs no path rewrite.
  - Another accepted L3 deviation: v5.0.0-10.4.16 (D9), alongside D-02.
- **Follow-ups:** the required changes below. Also the concurrent-session limit (v5.0.0-7.1.2) and the device list with revoke (spec 01 NFR; v5.0.0-7.5.2) are not decided here, but `usess` is built to support them.
- **Revisit when:** R2 mobile starts (D-02, `pm-mobile` token rules); the layered-cookies `__Host-Http-` prefix is supported by all target browsers; Valkey capacity is contended by queues; any requirement needs embedding the app in another origin (D4); or the L3 target for v5.0.0-10.4.16 is enforced for R1 customers.

### Required changes

| Area | Change | Owner |
| --- | --- | --- |
| `apps/api` auth-session module (new) | Endpoints of D1; session store (D2) with typed key builder, KMS data-key service, single-flight refresh lock; cookie helpers (D3); CSRF check (D4); lifetimes config (D5); logout and back-channel logout (D6); tenant-context resolver (D7); the single `AuthGuard`, `AuthPrincipal` and `@Public()` (D8). Config keys: `PUBLIC_ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_KMS_KEY_ID`, `SESSION_IDLE_SECONDS`, `SESSION_ABSOLUTE_SECONDS`, `STEP_UP_MAX_AGE_SECONDS`, all validated at start-up. Problem Details codes: `UNAUTHENTICATED`, `SESSION_EXPIRED`, `STEP_UP_REQUIRED`, `CSRF_REJECTED`, `TENANT_NOT_ALLOWED`, `TENANT_CONTEXT_MISMATCH`, `SESSION_STORE_UNAVAILABLE`, `IDENTITY_PROVIDER_UNAVAILABLE`, `LOGIN_TRANSACTION_INVALID`, `IDENTITY_NOT_LINKED` | Task 1 |
| API route prefix | The API serves everything under `/api` in every environment (global prefix). The Vite proxy stops rewriting the prefix. Reason: the ALB then needs no path rewrite (ALB URL rewrite support is **UNVERIFIED**). Health checks keep a documented path | Task 1 |
| `apps/web/src/features/auth` replacement | Remove `oidc-client-ts` and `react-oidc-context`; delete `oidc.ts` and the OIDC types. New `useSession` backed by `GET /api/auth/session` (TanStack Query), login and step-up by navigation, logout by `POST` then navigation to `redirectTo`. One API client adds `X-PM-CSRF: 1` to every non-safe request and sends `X-PM-Tenant` where a tenant-scoped screen needs it. `STEP_UP_REQUIRED` and `SESSION_EXPIRED` are handled in one place. A `/login-failed` route shows the stable code from D1. The existing `AuthBoundary`, `fake-auth.ts` and test wiring keep the seam PR #23 created | Task 2 |
| `infra/docker/keycloak/import/pm-dev-realm.json` | Apply D9 (placeholder secret, exact redirect and post-logout URIs for the dev origin, back-channel URL to the API container, timeouts, ACR map). `.env.example` gets a dev-only `PM_WEB_CLIENT_SECRET` and the compose file passes it to Keycloak and the API | Task 3 |
| `infra/` (ADR-0009 OpenTofu) | Secrets Manager entry, `session-tokens` KMS key, ALB rules (`/api/*` to API, fixed 404 for `/api/auth/backchannel-logout` from the internet), internal DNS name for Keycloak to reach the API, Valkey `noeviction` and AOF confirmed | ADR-0009 follow-up |
| ADR-0004 amendment | Replace "The API validates JWTs and handles authorisation itself (ADR-0005)" with: "For the web app the API holds the OIDC session server-side (ADR-0011) and authorises per request; for mobile and integrations it validates JWTs. In both cases the API handles authorisation itself (ADR-0005)." Done by the leader, as an amendment note, since accepted ADRs are not rewritten | Leader |
| `docs/security/threat-model.md` | Mark D-03 decided by ADR-0011. Update T-01 control 5, T-10 controls 1 and 4, V3, V7 and V10 rows of §4.3; add the D-02 style deviation for v5.0.0-10.4.16; add the new assets (session keys in Valkey, `session-tokens` KMS key) to A1 and A7; add the tests below to §5 | Leader or threat-model owner |
| `docs/product/modules/01-platform-core.md` | Record the proposed absolute lifetime (12 h) and step-up window (5 min), or amend them, in the NFR table | Leader |

**Tests to add** (each names the check it proves; all run in CI job `test`):

| Test | Proves |
| --- | --- |
| End-to-end sign-in (Playwright against dev Keycloak): open app, redirect to Keycloak, sign in, land on the requested page, `GET /api/auth/session` shows the user, and no token appears in page storage, the DOM, or any response body | D1, D2 |
| Login transaction: wrong `state`, reused transaction, missing `__Host-pm_tx` cookie, expired transaction and wrong `nonce` each fail with the stable code and create no session | D1 |
| Open-redirect: `return_to` of `//evil.test`, `https://evil.test` and `/\evil` is replaced with `/` | D1 |
| Cookie flags: the session cookie is named `__Host-pm_sid`, with `Secure`, `HttpOnly`, `Path=/`, `SameSite=Strict`, no `Domain`, and no `Max-Age` or `Expires`; the id is at least 256 bits and appears in no body or log | D3, v5.0.0-3.3.x |
| Email deep link: navigating from another site to `/projects/<id>` loads the page, and the SPA's `/api/auth/session` call is authenticated | D3 |
| CSRF rejection: a cookie-authenticated `POST` without `X-PM-CSRF`, with a wrong `Origin`, with `Sec-Fetch-Site: cross-site`, or with no `Origin` and no `Sec-Fetch-Site` returns `403 CSRF_REJECTED`; the same request with all three correct succeeds; a state-changing `GET` fails the route-metadata check | D4 |
| Session fixation: a session id planted before login is not accepted afterwards; the id after the callback differs from any earlier cookie, and the old session is destroyed; step-up also rotates the id | D2, v5.0.0-7.2.4 |
| Lifetimes: idle expiry at 30 minutes without activity, absolute expiry at 12 hours with continuous activity, `PEXPIREAT` set and never extended past the absolute limit (fake clock) | D5 |
| Refresh: rotation stores the new refresh token; two concurrent requests cause one refresh call; `invalid_grant` destroys the session and returns `SESSION_EXPIRED`; a Keycloak 5xx returns `IDENTITY_PROVIDER_UNAVAILABLE`. A Keycloak integration test replays an old refresh token against the pinned 26.8.2 and records what Keycloak does | D5 |
| Step-up: a stale `authTime` or low `acr` returns `STEP_UP_REQUIRED`; after step-up the policy passes; a step-up that comes back with a different `sub` is refused | D5, ST-14 |
| Logout revocation: after `POST /api/auth/logout` the old cookie returns `401`, the Valkey keys are gone, and the response carries `Clear-Site-Data` and the end-session URL with `id_token_hint` | D6 |
| Back-channel logout: a valid token revokes by `sid`; by `sub` alone revokes all that user's sessions; each of these returns `400` and changes nothing: bad signature, wrong `aud`, wrong `typ`, missing `events`, a `nonce` present, old `iat`, replayed `jti`; the endpoint is unreachable through the public ALB path in a staging check | D6, v5.0.0-10.5.5 |
| Tenant context: a user with memberships in two tenants uses both in one session; a tenant header for a non-member tenant returns `TENANT_NOT_ALLOWED`; a header that disagrees with the project's host tenant returns `TENANT_CONTEXT_MISMATCH`; the session record contains no tenant | D7 |
| Guard separation: valid cookie plus bearer for another user acts as the bearer's user; `Bearer garbage` plus a valid cookie is `401`; a token with `azp=pm-web` or without `pm-api` audience is refused on the bearer path; an unmarked route with no credentials is `401` | D8 |
| Realm export test: parse the realm import and assert D9 (confidential, implicit off, exact redirect URIs with no `*`, placeholder not a literal secret, back-channel on, timeouts, ACR map) | D9 |
| Secret hygiene: the gitleaks job passes; a log-redaction test shows no token, cookie value or client secret in output | D2, D9 |
