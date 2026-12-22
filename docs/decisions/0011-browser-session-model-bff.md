# 0011. Browser session model: backend-for-frontend with server-side sessions

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session (records threat-model decision D-03; the leader's rulings are listed in Context)

## Context

The web app (`apps/web`, PR #23) is an OIDC public client. It uses `oidc-client-ts` and `react-oidc-context`, and keeps the access, refresh and ID tokens in browser memory. Any script that runs in the page, such as a stored-XSS payload or a compromised dependency, can read those tokens and use them from anywhere. The IETF draft "OAuth 2.0 for Browser-Based Applications" (draft-ietf-oauth-browser-based-apps-27, 6 July 2026, still an Internet-Draft, not an RFC) describes exactly this threat in its section 5, and ASVS v5.0.0-10.1.1 asks that, with a backend-for-frontend (BFF), tokens "shall only be accessible for the backend".

The threat model (`docs/security/threat-model.md`) rates T-01 (stolen token or hijacked session), T-10 (browser attacks including token theft and CSRF) and T-11 (identity federation) as high-impact. Decision D-03 there says: use a BFF with an HttpOnly, `__Host-` session cookie for the web app and keep bearer tokens for mobile and API keys. D-02 accepts, for R1, that tokens are not sender-constrained (no DPoP or mTLS) and relies on 5-minute access tokens, refresh rotation with reuse detection, and step-up. ADR-0004 currently says "the API validates JWTs", which is true only for mobile and integrations once this ADR is accepted.

**Hosting is not AWS-only.** The owner moved hosting (ledger L-031, as relayed by the leader; not yet on `main` when this was written). Demos run on Render and Neon with synthetic data. Production is **one dedicated deployment per client in the UAE, on any provider**, including government data centres. ADR-0012 (deployment targets and portability, being written) governs hosting. ADR-0009 stays only as the AWS reference deployment. This ADR therefore depends on **ports**, not on AWS services (see "Ports and provider requirements"). AWS names appear only as examples.

Fixed inputs from the leader:

- The web app uses a BFF. Mobile (Expo, R2) and machine integrations keep bearer tokens.
- The web app and the API share **one origin** in every environment. How each provider achieves it is defined by ADR-0012. In dev the Vite proxy forwards `/api`. In the AWS reference an ALB routes `/api/*` to the API and everything else to the web container. The demo worker is settling the mechanism on Render.
- Valkey is already in the stack (ADR-0004) and runs with `noeviction` for BullMQ. This is a BullMQ requirement: its documentation says it "cannot work properly if Redis evicts keys arbitrarily" and that `noeviction` is the only safe policy.
- The API is a NestJS modular monolith (ADR-0004). The BFF is a module of the API (`auth-session`), not a separate service.
- ADR-0010 (site devices, kiosks and anonymous QR) is merged. Its device credentials are a separate strategy and are not changed here.

Requirements this must satisfy (spec 01 is `docs/product/modules/01-platform-core.md`):

- **Spec 01 "Non-functional requirements" table (NFR table), "Security / Session":** idle timeout 30 minutes (web), refresh-token rotation, device list with revoke. "Security / Authentication": MFA available to all, required for admin roles.
- **Spec 01 R-21:** role and ABAC changes take effect within 60 seconds, including cached sessions.
- **Spec 01 §10, U-14:** re-authentication (password or MFA) before signing.
- **Spec 01 §7 rule 10 and §13 question 4:** ASVS 5.0.0 Level 2 platform-wide, Level 3 for authentication and session management (decided by the leader).
- **Threat model:** ST-14 (stale `auth_time` is refused for step-up actions) and ST-04.

The brief for this ADR cited "R-20 to R-36, AC-25 and AC-26" of spec 01 as the session numbers. Those are not session rules (R-25 and AC-26 are about signature invalidation). The session numbers are in the NFR table and U-14 above. Spec 01 defines **no absolute session lifetime and no step-up window**, so D5 proposes them as technical defaults.

If nothing is decided, `apps/web/src/features/auth` keeps long-lived refresh tokens reachable by any script in the page, and T-01 and T-10 stay at "Medium until D-02 and D-03 are settled".

## Decision

The API gets an **auth-session module** that acts as a **confidential OpenID Connect client** of Keycloak (authorization code flow with PKCE) and keeps the resulting tokens **on the server only**. The browser holds one opaque, HttpOnly session cookie. The SPA never sees a token. Mobile and integrations are untouched: they send `Authorization: Bearer` and are validated as before.

Notation: `{origin}` is the single public origin of the environment, held in one validated config value (`PUBLIC_ORIGIN`). ASVS IDs are written `v5.0.0-x.y.z`. "Proposed default" means a value this ADR sets because no spec does; every one is configuration, validated at start-up.

### Ports and provider requirements

The auth-session module talks to infrastructure only through three ports (Std §2: adapters implement interfaces the application layer defines).

| Port | Contract | Example adapters |
| --- | --- | --- |
| `SessionStore` | Redis protocol: get, put with expiry, atomic compare-and-set on a revision (Lua `EVAL` or `WATCH`/`MULTI`), sets, sorted sets, `PUBLISH`/`SUBSCRIBE`, TTL | Valkey or Redis in a container; ElastiCache for Valkey (AWS reference); any managed Redis-protocol service |
| `SessionKeyProvider` | A **narrowed view of the ADR-0012 key-management port**: `wrap(dek)`, `unwrap(blob)` and `rotate()` (returns a new data key and its wrapped form). `sign` is added later, for `private_key_jwt` (D9). It uses its **own key-encryption key**, separate from the D-07 per-environment master key. The key-encryption key never leaves the provider | AWS KMS; Azure Key Vault; HashiCorp Vault transit; an **env-provided key (demo only, never client production)** |
| `SecretSource` | `get(name)` returns a secret string, read once at start-up by the config module | Environment variables (dev, demo); AWS Secrets Manager; Azure Key Vault secrets; Vault KV; mounted files |

**Provider requirements.** Any deployment target (ADR-0012) must provide all of the following. A target that cannot is not eligible for client production.

1. **TLS to Valkey**, as for every internal link.
2. **`maxmemory-policy noeviction`** on the Valkey instance that holds sessions. Valkey's documentation defines it as "New values aren't saved when memory limit is reached".
3. **AOF persistence** on that instance (Valkey: AOF "logs every write operation received by the server"). BullMQ also requires it.
4. **A single origin** for web and API (ADR-0012 defines the mechanism per provider).
5. **Ingress must not route `/api/auth/backchannel-logout` from outside.** If the provider cannot enforce that at the ingress, the endpoint **also** requires a network allow-list (Keycloak's address only) or mutual TLS, in addition to the token checks of D6.
6. **Time synchronisation (NTP)** on API and Keycloak hosts (D13).
7. A **key provider** and a **secret source** from the table above.

The `managed` provider is OpenBao transit (ADR-0012 Amendment 1, 2026-12-22); `rotate()` is done by rotating the key in the store and retiring the active data key (`keys:rotate-session`).

**Valkey topology ruling.** Client production uses a **separate Valkey instance for sessions**, with its own memory budget, so queues and sessions cannot starve each other. The demo may share one instance with BullMQ, protected by the caps and rate limits of D11. **On Render the demo must set the Key Value instance's maxmemory policy to `noeviction`**: Render's documentation lists it as a selectable policy ("Don't evict data. Instead, return an error on write operations whenever the instance is out of memory") and recommends it for job queues. Losing demo sessions on a restart is acceptable. Render's documentation says paid Key Value instances have disk-backed persistence (an AOF journal plus snapshot mode exists) and free instances do not, so AOF on the demo is true only on a paid plan; whether the demo uses one is **UNVERIFIED**.

### D1. The flow and endpoints

All endpoints live under `/api/auth`.

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/auth/login?return_to=` | GET (navigation) | Start login. Creates a login transaction and redirects (302) to Keycloak. Creates no session. |
| `/api/auth/callback` | GET (navigation, from Keycloak) | Validate the response, exchange the code, create the session, redirect to the validated `return_to`. |
| `/api/auth/session` | GET (fetch) | Report session state to the SPA. Returns `200 {authenticated:false}` or `200 {authenticated:true, user, idleExpiresAt, absoluteExpiresAt, acr, authTime}`. Never returns tokens. |
| `/api/auth/logout` | POST (fetch) | End the Keycloak session server to server, destroy the local session, return the result (D6). |
| `/api/auth/step-up?acr=&return_to=` | GET (navigation) | Re-authenticate at a higher level or more recently (D5). |
| `/api/auth/tenants` | GET (fetch) | The project picker: every project the identity participates in, across tenants, grouped by tenant, with the organisation's party type on each (D7). |
| `/api/auth/tenant` | POST (fetch) | Pick one of them: sets the active tenant and the active project (D7). |
| `/api/auth/sessions` | GET, DELETE (fetch) | Device list and revoke (D12). |
| `/api/auth/sessions/:sessionRef` | DELETE (fetch) | Revoke one other session (D12). |
| `/api/auth/backchannel-logout` | POST (Keycloak to API) | Keycloak back-channel logout (D6). Not for browsers. |
| `/api/auth/idp-events` | POST (Keycloak to API) | Signed credential-change and user-disable events (D12). Not for browsers. |

**Login start.** The module generates `state` (256-bit random), `nonce` (256-bit random) and a PKCE `code_verifier` (random, 43 to 128 characters, S256 challenge). It stores them in a **login transaction** record in the session store: key `pm:tx:<sha256(txId)>`, TTL 600 seconds, holding `state`, `nonce`, `codeVerifier`, `returnTo`, `createdAt`, and for step-up the expected `sub` and requested `acr`.

The transaction cookie **carries the `txId`, and its name is bound to `state`**: `__Host-pm_tx_<h>`, where `<h>` is the first 16 hex characters of `sha256(state)`. Attributes: `HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=600`, no `Domain`. The callback derives `<h>` from the `state` query value, reads that one cookie, and so two tabs, or a login and a step-up, each have their own cookie and transaction and coexist. At most 5 transaction cookies are issued per browser (counted by the number of live cookies on the request); the sixth start returns `429`.

The redirect carries `response_type=code`, `client_id`, `redirect_uri={origin}/api/auth/callback`, `scope=openid` (no `offline_access`), `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`.

`return_to` is accepted only as a same-origin path (starts with `/`, not `//`, no backslash, length at most 2,048) and is otherwise replaced with `/`. This closes open redirect (T-10).

**Callback.** In this order. Any failure ends the transaction and redirects to `/login-failed?code=<code>`, never to Keycloak again (no loop). `code` is one of an **allow-list** (a **redirect vocabulary**, not Problem Details: these strings are not entries of `PROBLEM_CODES`, and the list lives in its own constant, `LOGIN_FAILED_CODES`, in `packages/contracts` so the API and the web app share it): `LOGIN_TRANSACTION_INVALID`, `STATE_MISMATCH`, `IDP_ERROR`, `TOKEN_EXCHANGE_FAILED`, `ID_TOKEN_INVALID`, `IDENTITY_NOT_LINKED`, `STEP_UP_NOT_SATISFIED`, `LOGIN_BUSY`, `RATE_LIMITED`, `SESSION_STORE_UNAVAILABLE`. Any other internal reason is mapped to `LOGIN_FAILED`. The web app renders only from a fixed message map keyed by these codes and never reflects Keycloak's `error` or `error_description`.

1. Read the `__Host-pm_tx_<h>` cookie, load and **delete** the transaction (single use). Missing or expired gives `LOGIN_TRANSACTION_INVALID`.
2. Compare the `state` query value to the stored value in constant time (v5.0.0-10.1.2, 10.2.1). If Keycloak returned `error`, log it and fail without exchanging anything.
3. Exchange the code at the token endpoint over the back channel with **client authentication** and the `code_verifier` (v5.0.0-10.4.10, 10.4.6). Explicit timeout, no retry of the code exchange (codes are single use, v5.0.0-10.4.2).
4. Validate the ID token: signature against the JWKS of the pinned issuer (key source fixed in config, never taken from the token, v5.0.0-9.1.3), algorithm allow-list (`RS256` only, Keycloak's default), `iss` equals the configured issuer, `aud` equals `client_id` (v5.0.0-10.5.4), `exp`, and `nonce` equals the stored value (v5.0.0-10.5.1), all with the clock leeway of D13.
5. Identify the person by **(`iss`, `sub`)** and never by email (v5.0.0-10.5.2, T-11 control 1), mapping it to the global **`identity_id`** (the identity lookup of D7; users are tenant-scoped rows, one per tenant, all linked to one identity). Then list the identity's tenants through `tenants_for_identity` (D7). An identity that maps to no tenant is refused with `IDENTITY_NOT_LINKED`; the module does not create users. With exactly one tenant it becomes the active tenant, with several the session starts with no active tenant and the SPA shows the picker (D7).
6. Read `acr` and `auth_time` from the ID token (v5.0.0-6.8.4). For a **step-up** transaction, all of these must hold, otherwise `STEP_UP_NOT_SATISFIED` and the old session is left unchanged: `sub` equals the expected `sub` (a different person cannot step up another person's session); the returned `acr` is **at or above** the requested level, compared by the configured ordered ACR list (D5), not by string equality; and `auth_time` is **later than the transaction's `createdAt`** (minus the leeway), so a cached authentication from before the step-up started is refused.
7. **Mint a new session id** (D2); **replace first**: destroy any session the request's old cookie pointed to and store the new one under the same user; **then apply the session cap of D12**, which never selects the session just written (a step-up keeps the original `createdAt`, so without this rule the new session could look "oldest" and evict itself); set the session cookie, delete the transaction cookie, redirect to `returnTo`.

Keycloak is the only authorization server, so the mix-up defence of v5.0.0-10.2.2 does not apply. The issuer is still checked in step 4.

**Why.** This is the confidential-client BFF of the IETF draft section 6.1, which says the BFF "MUST act as a confidential client" and "MUST use the OAuth 2.0 Authorization Code grant". Making navigation endpoints standard server-side OIDC flows is also the draft's preferred shape (it notes that returning the authorization URI to the SPA "requires a custom implementation"). The transaction cookie is `SameSite=Lax` because the callback is a cross-site top-level navigation from Keycloak, and a Strict cookie would not be sent (see D3).

**Rejected.** The SPA starting the flow and the API exchanging the code (a split flow): it leaves `state` and the PKCE verifier in the browser and gains nothing. A single shared transaction cookie: a second tab overwrites the first and breaks its callback.

### D2. Token storage: server-side in the session store

- **Session id.** 256 bits from the platform CSPRNG, base64url, placed only in the cookie. This exceeds the 128-bit minimum of v5.0.0-7.2.3. Store keys use `sha256(sessionId)`, so a store dump or a log of keys is not a set of usable session ids.
- **Record** at `pm:sess:<hash>`: `v` (schema version), `identityId`, `activeTenantId` and `activeProjectId` (both null until chosen), `userId` (the user row of the identity in the active tenant, null while there is none), `iss`, `sub`, `kcSid` (Keycloak session id from the ID token `sid`), `createdAt`, `lastSeenAt`, `absoluteExpiresAt`, `authTime`, `acr`, `rev` (integer for compare-and-set), `nextRevalidateAt`, `deviceLabel` (browser and operating-system family parsed from the user agent, for the device list), `ipHash` (keyed hash, D11) and `refreshTokenEnc` with its `kid`. The **ID token and access token are not stored**: the API authorizes by session and database (ADR-0005), logout needs only the refresh token (D6), and the refresh grant proves the Keycloak session is still alive (D5). If a later feature must call another resource server for the user, that change adds the access token to the record and updates this ADR.
- **Indexes** (so revocation is O(1) and complete): `pm:kcsid:<sha256(iss|sid)>` to the session hash, and `pm:usess:<sha256(iss|sub)>` as a set of that user's session hashes. They carry the same TTL and are removed with the session.
- **Encryption at rest.** `refreshTokenEnc` is encrypted in the application with AES-256-GCM, a fresh 96-bit IV per write, and the session hash as additional authenticated data, so a ciphertext cannot be moved to another record. The key is a **data encryption key (DEK) wrapped by the `SessionKeyProvider`** (below). D-07 per-tenant data keys do **not** apply, because a session belongs to an identity and spans tenants (D7); a per-tenant key would force a tenant choice at login. The session key is separate from the field-encryption key (ADR-0005) so that compromising one purpose does not expose the other.
- **Data-key lifecycle.** There is **one wrapped DEK per `kid`**, stored **durably in PostgreSQL** in a small platform table:

  ```text
  session_key (kid uuid primary key, wrapped_dek bytea not null, provider text not null,
               created_at timestamptz not null, retired_at timestamptz null)
  ```

  Every instance unwraps a DEK by `kid` through the port and keeps it **in memory only** (never logged, never serialized). The table is **exempt from RLS and must be added to the reviewed allow-list of the RLS fitness test (ST-01)** with this reason: it has no `tenant_id` and no tenant data, a session belongs to an identity and spans tenants (D7), and each row is a wrapped key that is useless without the provider's key-encryption key. Its grants are `INSERT`, `SELECT`, and `UPDATE (retired_at)` for the API role only, and `DELETE` for the rotation job.
  - **Pooler-safe creation.** Session-level advisory locks do not work through a transaction pooler such as Neon's (ADR-0012, ADR-0013), so creation does not depend on one. The table has a **partial unique index on the active row**: `CREATE UNIQUE INDEX session_key_one_active ON session_key ((true)) WHERE retired_at IS NULL`.
  - **First start:** if the table has no active row, the instance calls `rotate()` (outside any transaction), then runs `INSERT ... ON CONFLICT DO NOTHING`, then **re-reads the active row** and unwraps that one. If another replica won the race, this instance discards its own new key and uses the winner's, so two replicas starting together create exactly one first key.
  - **When rotation happens:** on a schedule (proposed default every 30 days) and on demand after a suspected compromise.
  - **How a new `kid` is published:** the rotation job calls `rotate()` first (the provider call stays outside the lock), then runs **one short transaction under `pg_advisory_xact_lock`** (a transaction-scoped lock, which a transaction pooler supports): set `retired_at` on the previous active row, then insert the new row. A second concurrent rotation waits for the lock, sees a newer active row and does nothing. Instances learn of it in two ways: they re-read the newest active row every 60 seconds and encrypt new writes with it; and **decryption never depends on that refresh**, because an instance that meets an unknown `kid` in a record loads that row from Postgres, unwraps it, and caches it.
  - **Old kids:** a retired `kid` stays decryptable for **24 hours** after `retired_at` (longer than the 12-hour absolute session lifetime, and records are rewritten with the newest `kid` at each refresh). The rotation job deletes the row after that window.
  - **Restart and replicas:** because DEKs live wrapped in Postgres and never only in process memory, **a restart or a second replica never orphans a session**. If a record names a `kid` that no longer exists or cannot be unwrapped, the session is treated as invalid: destroyed, audited as `auth.session.revoked(key_missing)`, and the user signs in again. If the provider is temporarily unreachable and the key is not cached, the request returns `503 SESSION_KEY_UNAVAILABLE`, never anonymous.
- **TTL.** Each session key is written with `PEXPIREAT` set to `min(absoluteExpiresAt, now + idle)` and is pushed forward on activity but never past `absoluteExpiresAt` (D5). Expiry is therefore enforced by the store even if application code has a bug, and the application also checks both limits on every request.
- **Eviction.** Sessions are **never silently evicted**: the store runs `noeviction` (provider requirement 2). When memory is exhausted a write fails: login returns `503 SESSION_STORE_UNAVAILABLE`, which is logged at `error` and alerts, and is **not** treated as anonymous or as an invalid session. Memory is watched (D11). Capacity input (assumption, not a measurement): 5,000 concurrent users (spec 01 scale row) at about 3 KB per record is about 15 MB. All keys use the `pm:` prefix and a typed key builder (T-17 rule against raw string keys).
- **Store outage.** A failed read returns `503 SESSION_STORE_UNAVAILABLE`. The module never falls back to "no session" or to stateless acceptance.

**Why.** The IETF draft says server-side sessions give "a great level of control over active sessions, along with the possibility to revoke any session at will", and recommends them "only in small-scale scenarios" because of scalability costs. Our scale is 20,000 named users per product, and each client deployment is far smaller; a store lookup per request is a single round trip.

**Rejected.** (a) A **client-side (cookie-borne) session** holding the tokens: the refresh token exceeds practical cookie limits (v5.0.0-3.3.5, L3: name plus value at most 4,096 bytes) and a stolen cookie cannot be revoked server-side. (b) **PostgreSQL** as the session store: every request adds a write to the system of record. (c) A DEK generated per process and held only in memory: a restart or a second replica orphans every session encrypted by another process.

### D3. The cookie

`__Host-pm_sid=<sessionId>; Path=/; Secure; HttpOnly; SameSite=Strict`, with **no `Domain`** attribute and **no `Max-Age` or `Expires`** (a browser session cookie, though the server enforces the lifetimes of D5). This meets v5.0.0-3.3.1, 3.3.3 and 3.3.4. The `__Host-` prefix makes browsers reject the cookie unless it is `Secure`, has `Path=/` and has no `Domain`, so a sibling subdomain cannot set or overwrite it (the draft's reason for the prefix). The session id appears in no other channel: never in a URL, a response body, a log or a header other than `Set-Cookie` and `Cookie`.

**One cookie name in every environment, including local dev.** Local development runs on `http://localhost` (or `http://127.0.0.1`) with the same `__Host-pm_sid` and `Secure` cookie. This is supported by:

- MDN `Set-Cookie`: "The https: requirements are ignored when the Secure attribute is set by localhost" (accessed 2026-12-07).
- W3C Secure Contexts (Candidate Recommendation Draft, 10 November 2023): `localhost` and `127.0.0.0/8` are "Potentially Trustworthy" origins (accessed 2026-12-07).
- **A test run for this ADR:** Chromium 158.0.8127.88 through Playwright accepted `Set-Cookie: __Host-pm_sid=abc; Path=/; Secure; HttpOnly; SameSite=Strict` from `http://localhost` and from `http://127.0.0.1`, and sent it back on the next request (2026-12-07).
- Safari does **not** do this: the MDN browser-compatibility data for `Set-Cookie` notes that "Cookies with `Secure` flag are not sent to unsecured `http://localhost/` endpoints" and links WebKit bug 281149 (accessed 2026-12-07). **Safari is therefore unsupported for local development.** The e2e suite uses Chromium. Firefox is expected to work (MDN states the localhost exception generally) but was **not tested here (UNVERIFIED)**; the e2e suite does not depend on it. Every non-local environment is HTTPS.

The IETF draft section 6.1.3.2 recommends the `__Host-Http-` prefix, from the layered-cookies draft. This ADR uses plain `__Host-` as the leader ruled, because `__Host-Http-` is a draft and browser support is **UNVERIFIED**. HttpOnly gives the same JavaScript protection. Revisit when `__Host-Http-` has shipped in all supported browsers.

**SameSite=Strict.** Choice and reasoning:

- The IETF draft says the BFF SHOULD use `SameSite=Strict`.
- **OIDC callback.** The callback is a cross-site top-level navigation from Keycloak, so a Strict cookie is not sent on it. That is fine: the callback needs only the transaction cookie, which is `SameSite=Lax` (D1) and short-lived, and it needs no session cookie, because it creates the session.
- **Deep links from emails** (notifications link to records). A click on an email link is a cross-site top-level navigation, so the browser does not send `__Host-pm_sid` on that first document request. This is harmless because the document request is served by the static web container, which needs no authentication. The SPA then loads and calls `/api/auth/session` from same-site script, and the browser **does** send the Strict cookie on that request. The user lands on the linked record with no extra login.
- Browser behaviour for a redirect chain that begins cross-site (Keycloak, then callback, then `/`) is **UNVERIFIED** in detail across browsers. It does not matter for correctness, because no step of the chain after the callback depends on the session cookie. A Playwright test covers it.

**Rejected.** `SameSite=Lax`: it would send the cookie on cross-site top-level GET navigations, and would make D4's CSRF defence rest on method discipline (v5.0.0-3.5.3) alone for those requests. Strict costs nothing here, because the document request never needs the cookie. A `Secure`-less or renamed cookie in dev: it makes dev differ from production and hides bugs in the prefix rules.

### D4. CSRF defence for state-changing requests

For any request authenticated by the session cookie whose method is not `GET`, `HEAD` or `OPTIONS`, the guard requires **all** of:

1. The static request header `X-PM-CSRF: 1`. A cross-origin request that carries a custom header needs a CORS preflight, which the API never approves, so a forged request from another origin does not reach the handler (v5.0.0-3.5.1, 3.5.2). The web app's one API client adds the header to every non-safe request.
2. `Origin` equal to `{origin}` by exact comparison. If `Origin` is missing, `Sec-Fetch-Site` must be `same-origin`. If both are missing, reject.
3. If `Sec-Fetch-Site` is present, it must be `same-origin`.

A failure returns `403` with Problem Details code `CSRF_REJECTED`, logged at `warn` with the reason (`missing-header`, `bad-origin`, `bad-fetch-site`) and audited (D11). The API emits **no CORS response headers** for cookie-authenticated routes and never `Access-Control-Allow-Credentials`. Safe methods never change state (v5.0.0-3.5.3), enforced by a route-metadata test. Because `SameSite=Strict` (D3) already keeps the cookie off cross-site requests, this gives three independent layers.

Bearer-authenticated requests are **not** subject to this check. A browser cannot attach an `Authorization` header to a cross-site request without CORS approval, so there is no ambient credential to forge (see D8).

**Why this over the alternative.** A required custom header plus Origin check is what the IETF draft section 6.1.3.3.2 recommends for a BFF on the same origin ("the BFF SHOULD require ... a custom request header"). It needs no token endpoint and no extra state.

**Rejected.** A synchronizer or double-submit token: the draft calls it "not necessarily recommended over the CORS approach" and it adds a token endpoint, a second cookie and client plumbing for every form. Reconsider only if a requirement forces cross-origin cookie requests, such as embedding.

### D5. Lifetimes, token refresh and step-up

| Setting | Value | Where enforced | Basis |
| --- | --- | --- | --- |
| Idle timeout | 30 minutes | BFF (store TTL and check), Keycloak SSO Session Idle 30 minutes | Spec 01 NFR "Session" (web); v5.0.0-7.3.1 |
| Absolute lifetime | 12 hours | BFF and Keycloak SSO Session Max 12 hours | **Proposed default.** Spec 01 gives none; v5.0.0-7.3.2 and 7.1.1 require one to be documented. A site working day, with re-authentication each day. |
| Access token lifetime | 5 minutes | Keycloak | D-02 |
| Refresh | Rotation on, reuse detected | Keycloak and BFF | Spec 01 NFR; v5.0.0-10.4.8 |
| Step-up window | 5 minutes since `auth_time` | API guard | **Proposed default.** U-14 requires re-authentication before signing without a number. Configurable per action. |
| Clock leeway | 30 seconds default, 60 maximum | Token and logout-token validation | D13 |

All durations are configuration values validated at start-up, with these defaults. v5.0.0-7.1.1 requires the numbers and their justification to be documented, and this table is that record.

**Idle.** `lastSeenAt` and the store TTL are extended when a request arrives, but the write happens at most once per 60 seconds per session, to bound write load. Keycloak's SSO idle timeout equals the BFF's on purpose: if Keycloak's were longer, a user whose BFF session had idled out could sign back in silently with the Keycloak cookie, which defeats the idle timeout (v5.0.0-7.6.1). Keycloak adds a grace window to its idle timeout (its documentation says so), so the BFF is the authority, and Keycloak's setting is a ceiling.

**Absolute.** `absoluteExpiresAt = createdAt + 12 hours` is fixed at login and never extended, which also gives the refresh token an **absolute expiry** (v5.0.0-10.4.8 requires one even when sliding expiration is used): refresh rotation and idle activity slide the idle window only, Keycloak's SSO Session Max is the same 12 hours, and a refresh that would outlive `absoluteExpiresAt` is never attempted, including by step-up (a step-up replaces the session id but keeps the original `createdAt`, so step-up cannot be used to stay logged in beyond 12 hours).

**Refresh and revalidation.** The BFF calls Keycloak's token endpoint with the refresh token (client-authenticated) whenever `now >= nextRevalidateAt`, set to the access token's expiry minus 30 seconds, about every 4.5 minutes of activity. A successful refresh rotates the refresh token, which the BFF stores with a compare-and-set on `rev`. Refresh is **bounded**: a session attempts it at most once per access-token lifetime, because `nextRevalidateAt` gates it, and never concurrently, because of the single-flight lock below. **Audit exception (deliberate):** refresh failures are always audited (D11), individual refresh **successes are not**, because of volume (up to about 17 per second at the scale of D11's consequences); a metric counter `auth_refresh_total{result}` records them instead. These rules keep our side from ever reusing a token:

- Refresh runs **single-flight per session** under a store lock `pm:lock:<hash>`. The lock TTL is **15 seconds, longer than the 5-second token-call timeout** plus the write, so it cannot expire while the call is in flight.
- The compare-and-set write is a **fencing check on `rev`**: it succeeds only if `rev` still equals the value read before the call, and it increments `rev`. A holder whose lock was lost (for example after a long pause) fails the check and discards its result instead of overwriting a newer record.
- **Accepted failure mode:** if the process crashes after Keycloak has rotated the refresh token and before the compare-and-set write, the new token is lost and the old one is revoked at Keycloak. The next refresh returns `invalid_grant`, the session is destroyed and the user signs in again (silently, if the Keycloak SSO session is still alive). We accept this rare re-login in exchange for never reusing a rotated token.
- `invalid_grant` from Keycloak means the refresh token is expired, revoked or replayed. The BFF destroys the session, audits `auth.refresh.failure(invalid_grant)` and returns `401 SESSION_EXPIRED`. It never retries with the old token.
- A refresh that fails for any other reason (timeout, 5xx) returns `503 IDENTITY_PROVIDER_UNAVAILABLE` once the access token's expiry has passed, audits `auth.refresh.failure(unavailable)`, and keeps the session. See the negative consequence below.

This refresh is the "heartbeat" that proves the Keycloak session is alive. Role and permission changes do not depend on it, because the API reads roles and attributes from the database on every request through the policy service (ADR-0005), which is how spec 01 R-21 (60 seconds) is met. Revocation of the Keycloak session itself reaches the API **immediately** by back-channel logout (D6) and at the latest at the next heartbeat, within about 5 minutes. Whether Keycloak sends a back-channel logout when an administrator disables a user or terminates a session in its console is **UNVERIFIED** (its documentation describes the logout token for logout requests through the end-session endpoint); an integration test (below) settles it. The 5-minute heartbeat bounds the exposure either way.

**Refresh-token reuse detection** (v5.0.0-10.4.8 and D-02): the realm sets "Revoke Refresh Token" on, which Keycloak's documentation describes as revoking the used token and issuing a new one. How Keycloak reacts when an already used token is presented (for example, whether it also ends the user session) is **UNVERIFIED** (the Administration Guide's settings page does not describe it). Our own single-flight rule and the `invalid_grant` handling do not depend on it, and a Keycloak integration test asserts the behaviour on the pinned version, 26.8.2.

**Step-up (`acr`).** Realm "ACR to LoA mapping": `pm-password` is level 1, `pm-mfa` is level 2 (Keycloak documents ACR-to-LoA mapping and the Level of Authentication condition for step-up flows, and says the client should check `acr` in the token itself). The API holds the same **ordered list** (`pm-password`, `pm-mfa`) in config for "at or above" comparisons. Endpoints that need a stronger or fresher authentication declare it in their policy metadata: `stepUp: { minAcr: 'pm-mfa', maxAuthAgeSeconds: 300 }`. The guard checks the session's `acr` and `authTime` (v5.0.0-6.8.4, 10.3.4, 7.5.3). If they do not satisfy the policy, it returns `401` Problem Details `STEP_UP_REQUIRED` with extension members `acr` and `maxAge`. The SPA then navigates to `/api/auth/step-up?acr=pm-mfa&return_to=...`, which starts a login transaction (D1) with `acr_values`, `max_age` and the expected `sub`. On callback the checks of D1 step 6 apply, the session id is **rotated again** (v5.0.0-7.2.4 includes re-authentication), `acr` and `authTime` are replaced, and the user returns to the page to repeat the action. The server never replays the original request, because a replay of a signature or approval would defeat the point of asking. The values come only from a validated ID token, never from the request.

**Rejected.** (a) Sliding absolute lifetime, which makes the session immortal while used. (b) The BFF holding `offline_access` tokens: they outlive Keycloak SSO sessions and defeat idle timeout. (c) Step-up through `prompt=login` always: it forces a password prompt even when the user authenticated 10 seconds ago.

### D6. Logout

The ruling: the **ID token never appears in a browser URL**, and the BFF ends the Keycloak session itself.

1. **`POST /api/auth/logout`** (CSRF-protected, D4) loads the session and calls Keycloak's OIDC logout endpoint (`/realms/{realm}/protocol/openid-connect/logout`) **server to server**, as the confidential client, with the stored **refresh token** and the client credentials, with the 5-second timeout and no retry.
2. It then **always destroys the local session** (record, `kcsid` entry, `usess` membership), clears the cookie (`Set-Cookie` expiry in the past with the same attributes) and sends `Clear-Site-Data: "cache", "storage"` (threat-model T-10 and T-17: clear client state). A second logout with no session also returns 200 (idempotent). After this, the old cookie value is useless (v5.0.0-7.4.1).
3. The response is `200 {idpLogout: "ended" | "failed", code?}` and the SPA navigates to `/`. **If the Keycloak call failed, the local session is still destroyed, the failure is logged at `error` and audited in `auth.logout` (`idp=failed`), and the SPA shows a visible notice** ("You are signed out of this app, but the identity provider session could not be ended") rather than hiding it. A refresh token that Keycloak already treats as expired (`invalid_grant`) is recorded as `idp=already_ended`. The Keycloak SSO idle timeout (30 minutes) bounds the exposure of a failed call.
4. **Back-channel logout.** Keycloak POSTs a `logout_token` to `/api/auth/backchannel-logout` when a session ends at Keycloak. The handler verifies all of the following (v5.0.0-10.5.5; OIDC Back-Channel Logout 1.0): JWS signature against the pinned JWKS, `iss`, `aud` equals the client id, header `typ` is `logout+jwt`, the `events` claim contains the member `http://schemas.openid.net/event/backchannel-logout`, there is **no `nonce` claim**, `iat` is within 120 seconds (plus the D13 leeway), and the `jti` has not been seen (stored with `SET NX` for 5 minutes). If there is a `sid`, it deletes the matching session through the `kcsid` index. With only a `sub`, it deletes every session of that (`iss`,`sub`) through the `usess` set. It answers `200` with `Cache-Control: no-store`, and `400` for any invalid token, without saying which check failed. Unknown sessions are a `200` (our own logout in step 1 may have ended it already). The endpoint takes no cookie and no CSRF header, because Keycloak is not a browser.

   The endpoint must not be a public attack surface. Keycloak calls it by an **internal address**, and the ingress **must not route this exact path from outside** (provider requirement 5). If the provider cannot enforce that, the endpoint additionally requires an allow-list of Keycloak's address or mutual TLS. Token verification stays the primary control, and the endpoint is rate-limited (D11).

**Caveat on the Keycloak endpoint, found while verifying.** Keycloak's "Securing applications" documentation (OIDC layers, "Logout endpoint") says the endpoint "can also be invoked directly by the application" with the refresh token and client credentials, but calls this "a non-standard legacy format ... supported only because of the legacy Keycloak OIDC Java adapters", says "It is not recommended to use it directly from your applications", and recommends standard OIDC logout or the admin or account REST APIs. We follow the leader's ruling and keep the call in **one function** (`endIdpSession`) with an integration test on the pinned 26.8.2, so a change in Keycloak is caught by the test, not in production. If a future Keycloak release removes it, the fallbacks are the Admin REST session delete with a narrowly scoped service account (permissions **UNVERIFIED**) or a browser POST of RP-initiated logout. That is a trigger in "Revisit when".

**Rejected.** (a) The `id_token_hint` in a browser redirect URL (the original draft of this ADR): it places an ID token in a URL, in browser history and in referrer and proxy logs. (b) Logout as a plain `GET` navigation: any page could embed it and log users out (the forced-logout problem of v5.0.0-10.6.2 and 10.5.5). (c) Local destroy only, without ending the Keycloak session: the next login would succeed silently through the Keycloak cookie. (d) Front-channel logout: depends on a browser iframe, which third-party-cookie restrictions break.

### D7. Identity, tenants and the active tenant

**Users are tenant-scoped rows**, one per tenant, each linked to one global `identity_id`; the identity is what Keycloak authenticates. `pm_app` must never read a table across tenants (ADR-0005; the ruling and its SQL are ADR-0005 Amendment 1). Tenant discovery therefore uses a narrow index and a narrow function, not a cross-tenant read:

- **The index:** `identity_tenant(identity_id, tenant_id)`. It is **owned by `pm_migrator` and has no direct grants to `pm_app`**. It is maintained **only by the tenancy module through the `SECURITY DEFINER` functions `register_identity_tenant` and `unregister_identity_tenant`, in the same transaction** as the change to `users.identity_id`. An entry is written when the holder accepts an invitation, not when an admin creates the user row.
- **The read path:** `tenants_for_identity(identity_id uuid) RETURNS SETOF uuid`, `SECURITY DEFINER` with a **pinned `search_path`**, `EXECUTE` granted to `pm_app`. It returns tenant ids and nothing else.
- **Project to host tenant:** the same pattern: a `SECURITY DEFINER` lookup, `host_tenant_for_project(identity_id, project_id)`, returns only the host `tenant_id`, and only if the identity is indexed for that tenant, so an unknown and a foreign project both return `NULL` (ADR-0005 Amendment 1). The caller passes the `identityId` of the verified session. Everything else is read under RLS.
- **(`iss`, `sub`) to `identity_id`:** also a narrow `SECURITY DEFINER` lookup, `identity_for_subject(iss, sub)`, which returns the `identity_id` only, or `NULL` for an unknown subject (defined in ADR-0005 Amendment 1), so no cross-tenant table is readable by `pm_app`. On the first sign-in of a subject, the auth-session module calls `ensure_identity(iss, sub)` to create the identity row.

**How a tenant user gets linked to an identity (the only way).** The tenant list that `tenants_for_identity` returns is what a person sees at sign-in, so whoever can add a row to `identity_tenant` can put a tenant into someone else's login list. The threat this closes is a **tenant poisoning another person's login list**: an admin of tenant A creating a user row linked to a victim's `identity_id` so that A appears in the victim's picker, or so that the victim's session can act in A. The rules:

- **Only the identity's holder links.** A tenant user is linked to an IdP identity on **invitation acceptance**, and the linked identity is the **verified token's `sub`** of the person accepting, taken from the validated ID token of D1 (issuer and `sub`), never from request input.
- **An admin never supplies an identity id.** Users an admin creates start **unlinked** (`identity_id` null) and are not reachable by any login until their holder accepts an invitation.
- **The invitation token** is random (256 bits), **single use**, stored only as a **SHA-256 hash**, has an **expiry** (spec 01 gives 14 days for invites, a product default (configurable)), and is **bound to one tenant and one user row**. Acceptance checks hash, expiry, unused state, and that the tenant and user match, then marks it used in the same transaction.
- **Linking is one transaction:** it writes `users.identity_id` and calls `register_identity_tenant` (the tenancy module's `SECURITY DEFINER` function that maintains `identity_tenant`). Only after that commit does `tenants_for_identity()` list that tenant at sign-in.
- **Email-based auto-linking is not allowed.** An email address is not proof of identity ownership across tenants (another tenant's admin, or a tenant-controlled IdP, can assert any email, T-11), so no step compares email addresses to find or merge an identity, in any flow.

**Project picker (owner instruction L-038, as relayed by the leader).** The active context is chosen through a **project picker**: on login the user sees **every project their identity participates in, across tenants**, each with **their organisation's party type** (developer, consultant, contractor, subcontractor, supplier). Picking a project sets `activeTenantId` (the project's host tenant) **and** the active project (`activeProjectId`) in one step. The list is built from `tenants_for_identity()` and, for each tenant, the participants and projects read under that tenant's RLS context.

**Login.** After the callback maps (`iss`, `sub`) to `identityId`, the module calls `tenants_for_identity`. `GET /api/auth/tenants` is the project picker: for **each** tenant, the module sets that tenant's context and reads the tenant name, the user row, and the projects the identity participates in with its organisation's party type, **under RLS**, then returns `[{tenantId, name, projects: [{projectId, name, partyType}]}]`. It is an identity-level route and is rate-limited and audited (D11).

**The session record** holds `identityId`, `activeTenantId`, and the `userId` of the user row in the active tenant. It holds no role list and no permission cache. **Switching** (`POST /api/auth/tenant` with `{tenantId, projectId?}`, where a `projectId` must belong to that tenant and to a project the identity participates in; CSRF-protected, rate-limited, audited as `auth.tenant.switched`) checks that the target is in `tenants_for_identity`, **re-resolves `userId` under the new tenant's context** (an inactive or missing user row is refused with `403 TENANT_NOT_ALLOWED`), and **re-applies the existing rules**: if a role the user holds in that tenant requires step-up (for example MFA for admin roles) and the session's `acr` or `authTime` does not satisfy it, the answer is `STEP_UP_REQUIRED` (D5), and a successful switch **rotates the session id** (D2), keeping `createdAt`, so a session id never carries over from one tenant context to another.

**Per request**, the tenant context is chosen like this, so two tabs on two companies still work:

1. **Project-scoped route** (`/api/projects/:projectId/...`): the module takes the project's **host tenant** from the `SECURITY DEFINER` lookup above, may check again that it is in `tenants_for_identity` as defence in depth (the bound lookup above already returns the tenant only if the identity is indexed for it; a guest participant acts inside the host tenant for that project only), sets that tenant's context, resolves `userId` there under RLS, and checks project membership. The client never supplies a tenant.
2. **Tenant-scoped route** (tenant administration, billing, portfolio): the client sends `X-PM-Tenant: <tenant id>`; without it the session's `activeTenantId` is used. The tenant must be in `tenants_for_identity`, otherwise `403 TENANT_NOT_ALLOWED`.
3. **Identity-level route** (session info, tenant list and switch, device list): no tenant context is set and tenant tables are not reachable.

If both a project and a header are present and they disagree, the request is rejected (`400 TENANT_CONTEXT_MISMATCH`), not resolved in favour of either. For a tenant other than the active one, `userId` is resolved the same way and kept in a short per-instance cache (30 seconds, keyed by identity and tenant), so a removed user row stops working within the R-21 bound. Membership and permissions are always evaluated by the policy service per request, never copied into the session. The "last used tenant" preference is a UI convenience and never grants access. The tenant id of every request is written to the log and the audit trail, together with `sidHash`, the first 8 hex characters of `sha256(sessionId)`, for troubleshooting without exposing the id.

**Rejected.** (a) A cross-tenant `SELECT` on a users table by `pm_app` to find tenants: it breaks the isolation rule that RLS and ADR-0005 exist for. (a2) Linking by email, or letting an admin enter an identity id: both let one tenant write into another person's login list (see above). (b) Granting `pm_app` direct `SELECT` on `identity_tenant`: the index would become a general cross-tenant read. (c) Forcing one tenant per session with no per-request choice: it breaks the multi-company user who has two tabs open on two companies.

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
  | { kind: 'session'; identityId: IdentityId; sessionRef: SessionRef; acr: string; authTime: Date }
  | { kind: 'bearer'; identityId: IdentityId; clientId: string; acr: string; authTime: Date };
```

API keys (spec 01 R-30) and ADR-0010 device credentials stay separate strategies, unchanged by this ADR. The tenant context (`tenantId`, `userId`, D7) is resolved after the principal and is a separate value. Handlers receive only the principal and that context, never the cookie or the header. Policy evaluation, step-up checks and audit entries record `kind`. Tests prove the separation (see Consequences): a request with a valid cookie and a valid bearer token for a different user acts as the bearer's user and ignores the cookie; `Bearer garbage` plus a valid cookie is `401`; a cookie-only `POST` without the CSRF header is `403`.

**Mobile (Expo, R2) is deferred to a later ADR.** That ADR must cover: sign-in in the **system browser** (RFC 8252, BCP 212: native apps use an external user-agent, accessed 2026-12-07), **PKCE** (RFC 8252 says authorization servers MUST support it for native clients), **secure on-device storage** of the refresh token, **refresh rotation**, and the **bearer path of this decision** (`pm-mobile` as an allow-listed `azp`). Labourers never log in (spec 01 R-20, L-026); they have no session of any kind.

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
| `post.logout.redirect.uris` | empty: logout is server to server (D6), so no browser logout redirect is registered |
| `webOrigins` | empty (all token calls are server to server, so no CORS) |
| Back-channel logout | URL on an internal address, `/api/auth/backchannel-logout`, "session required" on, revoke offline sessions off; front-channel logout off |
| `accessTokenLifespan` | 300 seconds |
| SSO Session Idle / Max | 1,800 / 43,200 seconds (D5) |
| Refresh | "Revoke Refresh Token" on, "Refresh Token Max Reuse" 0 |
| ACR to LoA | `pm-password` = 1, `pm-mfa` = 2 |
| Audience | the `pm-api` audience mapper is **not** added to `pm-web`; it is added to bearer clients only |

The realm field names above are written from the Keycloak admin console labels and must be confirmed against an export of the pinned image (26.8.2): **UNVERIFIED**.

**Client credential.** The secret is read through the **`SecretSource` port** as `OIDC_CLIENT_SECRET` (AWS Secrets Manager is the AWS example, an environment variable is the demo and dev adapter) and set in Keycloak from the same secret by the realm pipeline. It is read only by the config module, validated at start-up (fail fast, Std §3), redacted by the logger, and rotated on any suspected leak. **Dev:** the realm import contains the placeholder `${PM_WEB_CLIENT_SECRET}`. Keycloak's import documentation confirms that placeholders resolve from environment variables, and `.env.example` supplies a clearly dev-only value. The real value never appears in the repository (this repository is public).

**Accepted deviation.** ASVS v5.0.0-10.4.16 (L3) wants strong client authentication based on public-key cryptography (for example `private_key_jwt` or mTLS) for a confidential client. A shared client secret does not meet it. This is recorded next to D-02 as an accepted L3 deviation for R1. The upgrade path is Keycloak's "Signed JWT" client authenticator with the key-management port's `sign` operation (added then), which changes only the token-endpoint call in the module.

**Rejected.** Keeping `pm-web` public with PKCE and a cookie wrapper: no client authentication means that anyone who steals an authorization code and its verifier can redeem it, and v5.0.0-10.4.10 asks for authenticated back-channel requests.

### D10. Problem codes and required changes

**Problem codes come from the catalogue.** No-credentials and invalid-credentials answers use the existing `UNAUTHORIZED` (401), not a new code. **Every new code is added to `PROBLEM_CODES` in `packages/contracts/src/problem.ts`, with its HTTP status, in the same change, and never written as an inline string.** The new codes are: `SESSION_EXPIRED` (401), `SESSION_REVOKED` (401), `STEP_UP_REQUIRED` (401, with `acr` and `maxAge` extension members), `CSRF_REJECTED` (403), `RATE_LIMITED` (429), `TENANT_NOT_ALLOWED` (403), `TENANT_CONTEXT_MISMATCH` (400), `SESSION_STORE_UNAVAILABLE` (503), `SESSION_KEY_UNAVAILABLE` (503), `IDENTITY_PROVIDER_UNAVAILABLE` (503) and `LOGIN_BUSY` (503). The `/login-failed?code=` allow-list of D1 is a redirect vocabulary and is **not** Problem Details.

The rest of the required changes are in the table in Consequences.

### D11. Audit events, rate limits, pending-transaction cap and memory alert

**Audit events.** Every event below is written through the audit module (same-transaction writer with the hash chain, spec 01 §4.2), so each is tamper-evident. **Every auth endpoint has at least one audit event and a rate limit.** Fields on every event: `sidHash` (SHA-256 of the session id, when one exists), `sub` (with `iss`) and `identityId` when known, `ipHash`, `tenantId` **if known**, `requestId`, UTC time. `ipHash` is a **keyed hash** (HMAC-SHA-256 with a pepper from `SecretSource`), so events can be correlated without storing raw IP addresses (PDPL, ADR-0005). **Tokens, cookies, codes, `state`, `nonce` and secrets never appear in an event** (Std §5, v5.0.0-16.3.3).

| Event | Emitted when | Extra field |
| --- | --- | --- |
| `auth.login.started` | `GET /login` creates a transaction | `step_up` = true or false |
| `auth.login.success` | Session created (D1 step 7) | `acr` |
| `auth.login.failure` | Callback fails | `code` (the allow-list of D1) |
| `auth.logout` | `POST /logout` handled | `idp` = `ended`, `failed` or `already_ended` |
| `auth.session.expired` | Idle or absolute limit reached, found on a request or by the stream check | `kind` = `idle` or `absolute` |
| `auth.refresh.failure` | A refresh did not succeed | `invalid_grant` or `unavailable` |
| `auth.csrf.rejected` | D4 check fails | `reason` |
| `auth.stepup.requested` | `STEP_UP_REQUIRED` returned or step-up started | `minAcr`, `maxAge` |
| `auth.stepup.success` | Step-up callback accepted | `acr` |
| `auth.stepup.failure` | Step-up callback refused | `code` |
| `auth.sessions.listed` | `GET /sessions` served | `count` |
| `auth.tenants.listed` | `GET /tenants` served | `count` |
| `auth.tenant.switched` | `POST /tenant` accepted | `from`, `to` (tenant ids) |
| `auth.rate_limited` | A request got `429` | `endpoint`, `limit` = `ip` or `client` |
| `auth.idpevent.accepted`, `auth.idpevent.rejected` | A signed `idp-events` call was processed or refused | `type`, `reason` for a rejection |
| `auth.backchannel.accepted` | Valid logout token processed | `by` = `sid` or `sub`, `count` |
| `auth.backchannel.rejected` | Logout token invalid | `reason` (internal; the response does not say) |
| `auth.session.revoked` | A session was ended by anything except its own logout or expiry | `reason` = `cap_exceeded`, `device_list`, `credential_change`, `user_disabled`, `role_change`, `admin`, `backchannel`, `key_missing` |

Events with no tenant (a failed login, a CSRF rejection before authentication) have no `tenantId`; the audit module must accept a platform-level stream for them (open question below). **Deliberate exceptions.** (1) Individual refresh successes are not audited (D5); a metric counter records them. Refresh failures always are. (2) A `GET /session` that succeeds is not audited: it is read-only, polled by the SPA, and returns no sensitive data; it is rate-limited, `429`s are audited through `auth.rate_limited`, and a metric counter records the calls. To stop an attacker flooding the audit chain, events that an unauthenticated caller can trigger (`auth.login.started`, `auth.login.failure`, `auth.csrf.rejected`, `auth.rate_limited`, `auth.backchannel.rejected`, `auth.idpevent.rejected`) are written **at most once per `ipHash` per event name per minute** with a repeat counter (proposed default).

**Rate limits.** The limiter counts in the `SessionStore` port (so replicas share state). Over the limit returns `429` Problem Details `RATE_LIMITED` (a catalogue code, D10) with `Retry-After`, and the SPA login-failed page shows `RATE_LIMITED`. "Client" means one browser: the session cookie hash when present, otherwise the transaction cookie, otherwise none (the IP limit still applies). All values are proposed defaults and configurable.

| Endpoint | Per IP | Per client |
| --- | --- | --- |
| `GET /login` | 20 per minute | 5 per minute |
| `GET /step-up` | 20 per minute | 3 per minute |
| `GET /callback` | 30 per minute | 5 per minute |
| `GET /session` | 300 per minute | 60 per minute |
| `POST /logout` | 10 per minute | 5 per minute |
| `GET /tenants` | 60 per minute | 20 per minute |
| `POST /tenant` | 20 per minute | 5 per minute |
| `GET /sessions` | 60 per minute | 20 per minute |
| `DELETE /sessions/:sessionRef` | 30 per minute | 10 per minute |
| `DELETE /sessions` | 10 per minute | 3 per minute |
| `POST /backchannel-logout`, `POST /idp-events` | 60 per minute | not applicable |

The limiter itself **fails closed** (`503`) if the store is unreachable, like the session store.

**Global cap on pending login transactions.** `/login` is the one unauthenticated endpoint that writes state, so it is the denial-of-service lever. A sorted set `pm:tx:pending` (members are transaction hashes, scores are expiry times) is trimmed and counted in one atomic script on each start. When the count reaches the cap (default 50,000 globally, 10 per `ipHash`; measured at 730 bytes per pending sign-in and 2.3 KB with the longest `return_to`, about 108 MiB at worst on the 256 MB store), `/login` returns `503 LOGIN_BUSY` with `Retry-After`, logs at `warn` and alerts.

**Memory alert.** The session store raises an alert when `used_memory / maxmemory` exceeds **70 %**, and an `error` alert on any rejected write. The demo, which may share an instance with BullMQ, is protected by these caps and limits.

### D12. Concurrent sessions, device list and credential change

**Cap.** At most **5 concurrent web sessions per user** (this is the documentation v5.0.0-7.1.2 asks for). The cap counts per **identity** (the Keycloak subject, D7), not per tenant user row. At login (D1 step 7), after the new session is written and any session it replaces is destroyed, the module counts the identity's `usess` set atomically. If it holds more than 5, the **oldest session by `createdAt`, excluding the one just written, is evicted**, deleted exactly like a logout, and audited as `auth.session.revoked(cap_exceeded)`. The evicted browser's next request returns `401 SESSION_REVOKED`. A step-up replaces a session before the count, so it never counts as a sixth and never evicts the current session.

**Device list (spec 01 NFR; v5.0.0-7.5.2).**

- `GET /api/auth/sessions` returns the user's sessions: `sessionRef` (an opaque handle: the first 12 bytes of the session hash, base64url, usable only inside that user's own `usess` set), `createdAt`, `lastSeenAt`, `deviceLabel`, and `current: boolean`. It returns no id, no token and no IP.
- `DELETE /api/auth/sessions/:sessionRef` revokes one other session; `DELETE /api/auth/sessions` revokes **all other** sessions. Both require a recent authentication (**step-up policy `minAcr: pm-password`, `maxAuthAgeSeconds: 300`**), as v5.0.0-7.5.2 requires re-authentication with at least one factor, and both are CSRF-protected. Audit reason: `device_list`.

**Destroy other sessions on credential or access change.** One service method, `revokeSessions(identityId, { except?, reason })`, deletes sessions through the `usess` set. It is called when:

| Trigger | Source | Reason |
| --- | --- | --- |
| Password or MFA changed or removed (v5.0.0-7.4.3) | Keycloak event (below), or the callback of an application-initiated action | `credential_change` (current session kept if the change was made in it) |
| Identity disabled or deleted (v5.0.0-7.4.2) | The platform identity service (in process) and the Keycloak event | `user_disabled` (all sessions of the identity) |
| A user row disabled or removed in **one** tenant | The tenancy module | Not a session event: the `identity_tenant` row is deleted in the same transaction, so the tenant leaves the identity's tenant list, and that tenant's context stops resolving within the 30-second cache of D7 (R-21). Sessions for the identity's other tenants continue |
| Sensitive role change | The role service (in process): a change that adds or removes a role marked `sensitive` in the role template (tenant administration, payment or IPC approval, signature authority; the marking is part of the permission catalogue work) | `role_change` (all of that user's sessions, so the next sign-in carries a fresh authentication) |

**How the API learns of a credential change made in Keycloak.** Keycloak's Server Administration Guide lists only two built-in event listeners, a logging listener and an email listener, so there is **no built-in HTTP notification**. The decision is a **small custom Keycloak event listener** (`pm-session-events`, shipped with our Keycloak image and covered by realm-as-code review) that forwards `UPDATE_PASSWORD`, `UPDATE_CREDENTIAL`, `UPDATE_TOTP`, `REMOVE_TOTP` and user-disabled events to `POST /api/auth/idp-events`. The payload is signed (HMAC with a secret from `SecretSource`), carries a timestamp and `jti` against replay, and is rate-limited. The endpoint has the same reachability rules as the back-channel endpoint (provider requirement 5). Keycloak also documents "application-initiated actions" (`kc_action=UPDATE_PASSWORD` on the login URL, returning `kc_action_status`), a Keycloak-proprietary mechanism "unsupported by the OIDC specification"; the in-app "change password" button may use it, and a `success` status triggers `revokeSessions` directly. Both paths are needed: the second covers only changes started from our app. The effort of the custom listener is **UNVERIFIED** and is an open question.

An administrator can also end a user's sessions through the same method; the permission name is added to the catalogue (v5.0.0-7.4.5), outside this ADR.

**Rejected.** (a) No cap: unbounded sessions per user make the device list unusable and a leaked credential harder to contain. (b) Relying on the 5-minute heartbeat to notice a password change: a changed password would leave other browsers signed in for minutes, contrary to v5.0.0-7.4.3. (c) Polling Keycloak's admin API for credential changes: it needs a standing admin credential in the API.

### D13. Streams (SSE, WebSocket) and clock skew

**Streams.** Server-sent events and WebSockets are long-lived and authenticated once, so they must follow the session.

- **At connection or upgrade**, the cookie is checked exactly like a request (D8 session path, idle and absolute limits), and the **`Origin` header is compared strictly to `{origin}`** (v5.0.0-4.4.2); browsers do not apply CORS to WebSockets, so this check is the defence. WebSocket connections are WSS only (v5.0.0-4.4.1). An upgrade with a missing or foreign `Origin` is refused with `403`, audited as `auth.csrf.rejected`. The handshake does not accept the session id in the URL or in a query string.
- **Binding:** the open stream is registered under the session hash. When a session is revoked (logout, cap, back-channel logout, credential change), the API publishes the hash on a `pm:revoked` channel of the `SessionStore` (`PUBLISH`); every replica closes the local streams bound to that hash. The back-channel path reaches the right streams through the `kcsid` index. This works across replicas.
- **Expiry:** server-pushed events do not refresh the idle timer. A stream is closed at the session's idle or absolute deadline, checked on a 30-second tick, and audited as `auth.session.expired`.

**Clock skew.** Token and logout-token validation allow a leeway of **at most 60 seconds** (default 30), configuration-validated at start-up so it cannot be set above 60. **NTP is required** on the API and Keycloak hosts (provider requirement 6; v5.0.0-16.2.2 requires synchronized logging time sources). Windows such as the 120-second `iat` window of D6 are defined **plus** this leeway, and never replaced by it.

## Alternatives considered

Per-decision rejected options are given inside D1 to D13. These are the architecture-level options.

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Tokens in SPA memory (today: `oidc-client-ts`, public client) | No server state; smallest change | Any script in the page can read or use the refresh token (IETF draft section 5); fails v5.0.0-10.1.1; T-01 and T-10 stay open | The threat model made D-03 for this reason |
| Token-mediating backend (draft section 6.2): backend does the code flow and hands the **access token** to the SPA | SPA calls the API with bearer tokens; no cookie CSRF | Access tokens still live in JavaScript, so a script can steal and use them | v5.0.0-10.1.1 prefers tokens never reach the browser |
| BFF with client-side (encrypted cookie) session | No store read; scales without state | Cookie size limit (v5.0.0-3.3.5); a stolen cookie cannot be revoked; logout and back-channel logout cannot invalidate it | See D2 |
| A separate BFF service or proxy (for example an OAuth2 proxy) | Reuses a product; isolates the code | One more service to run and secure in every client deployment; session and tenant logic would still need an API integration | ADR-0004 keeps the number of moving parts low |
| BFF plus DPoP or mTLS now (sender-constrained tokens) | Meets v5.0.0-10.3.5 and 10.4.14 (L3) | Complexity for Expo and the SPA; the BFF keeps tokens server-side so the browser gap is already closed | D-02: accepted R1 deviation, revisit at R2 mobile |
| Cloud-specific session design (for example KMS and ALB baked in) | Least code on AWS | Breaks per-client deployments on other providers and government data centres (L-031) | Ports and provider requirements instead |

## Consequences

- **Positive:**
  - No OAuth token is reachable from browser JavaScript, so XSS can no longer exfiltrate a long-lived credential (T-01, T-10).
  - Revocation is immediate and complete: logout, back-channel logout, device list, cap eviction and credential change all delete store keys and close streams.
  - The SPA gets simpler: it has no OIDC library, no silent renew and no token handling.
  - A single guard with a typed principal makes the credential path explicit and testable.
  - Nothing is tied to one cloud: three ports and a short list of provider requirements.
- **Negative:**
  - The API now holds user credentials at rest, so the session store, the `session_key` table and the key provider become high-value assets (T-16, T-17 extend to session keys).
  - Every web request costs a store read, and every active user costs a Keycloak refresh about every 5 minutes. At 5,000 concurrent users that is roughly 17 token calls per second (5,000 users every 300 seconds, an upper bound that assumes every user is active all the time).
  - **Keycloak becomes an availability dependency for web users**: once an access token is past its expiry and Keycloak is unreachable, the API returns `503` (D5). We chose fail-closed over a grace period, so as not to hold sessions open that Keycloak may already have revoked.
  - The logout call uses a Keycloak endpoint the documentation labels legacy and not recommended (D6), guarded by one function and a test.
  - Detecting password and MFA changes needs a custom Keycloak event listener, a component we must build and maintain (D12).
  - Back-channel logout and `idp-events` need a private route from Keycloak to the API, enforced differently per provider.
  - Strict cookies mean the first document load from an email link is unauthenticated, and the SPA decides what to show (D3).
  - The API must serve under `/api` itself (see Required changes) so that no provider needs a path rewrite.
  - Safari is unsupported for local development (D3).
  - Another accepted L3 deviation: v5.0.0-10.4.16 (D9), alongside D-02.
- **Follow-ups:** the required changes below, and ADR-0012 must define, per provider, the single-origin mechanism and how provider requirement 5 is met.
- **Revisit when:** R2 mobile starts (D-02, the mobile ADR, `pm-mobile` token rules); the layered-cookies `__Host-Http-` prefix is supported by all target browsers; Valkey capacity is contended by queues (demo shared instance); any requirement needs embedding the app in another origin (D4); Keycloak deprecates the direct logout endpoint (D6); or the L3 target for v5.0.0-10.4.16 is enforced for R1 customers.

### Required changes

| Area | Change | Owner |
| --- | --- | --- |
| `apps/api` auth-session module (new) | Endpoints of D1, D7, D12; the three ports with adapters (`SessionStore` Valkey, `SessionKeyProvider` env-key demo adapter first, then AWS KMS and others as ADR-0012 needs; `SecretSource` env first); session store (D2) with typed key builder, DEK cache and rotation job, single-flight refresh with fencing; cookie helpers (D3); CSRF check (D4); lifetimes config (D5); logout and back-channel logout (D6); identity and tenant resolver with the `SECURITY DEFINER` lookups (D7); the single `AuthGuard`, `AuthPrincipal` and `@Public()` (D8); audit emission, rate limits, pending-transaction cap, memory metric (D11); `revokeSessions` and its callers (D12); stream registry and `pm:revoked` channel (D13). Config keys: `PUBLIC_ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_KEY_PROVIDER`, `SESSION_IDLE_SECONDS`, `SESSION_ABSOLUTE_SECONDS`, `SESSION_MAX_PER_IDENTITY`, `STEP_UP_MAX_AGE_SECONDS`, `CLOCK_LEEWAY_SECONDS`, `MAX_PENDING_LOGIN_TX`, all validated at start-up. Problem codes: use the existing `UNAUTHORIZED`; add the new codes of D10 to `PROBLEM_CODES` in `packages/contracts/src/problem.ts` with their HTTP statuses, never inline; add `LOGIN_FAILED_CODES` beside it (D1) | Task 1 |
| Database | `session_key` table (D2) with a migration, the partial unique index on the active row, the grants of D2, and an entry on the RLS fitness test (ST-01) allow-list stating the reason. `identity_tenant`, `tenants_for_identity`, the project-to-host-tenant lookup and the (`iss`,`sub`) to identity lookup (D7): owned by `pm_migrator`, `SECURITY DEFINER` with a pinned `search_path`, `EXECUTE` only for `pm_app`, no direct table grants; defined together with ADR-0005 Amendment 1 (PR #42), and added to the ST-01 allow-list or covered by it | Task 1 and the tenancy task |
| API route prefix | The API serves everything under `/api` in every environment (global prefix). The Vite proxy stops rewriting the prefix. Reason: no provider then needs a path rewrite (ALB URL-rewrite support is **UNVERIFIED**). Health checks keep a documented path | Task 1 |
| `apps/web/src/features/auth` replacement | Remove `oidc-client-ts` and `react-oidc-context`; delete `oidc.ts` and the OIDC types. New `useSession` backed by `GET /api/auth/session` (TanStack Query), login and step-up by navigation, logout by `POST` then navigation to `/`, showing the notice when `idpLogout` is `failed`. A device-list screen. One API client adds `X-PM-CSRF: 1` to every non-safe request and sends `X-PM-Tenant` where a tenant-scoped screen needs it. `STEP_UP_REQUIRED`, `SESSION_EXPIRED` and `SESSION_REVOKED` are handled in one place. A `/login-failed` route renders only from the fixed code map. The existing `AuthBoundary`, `fake-auth.ts` and test wiring keep the seam PR #23 created | Task 2 |
| `infra/docker/keycloak/import/pm-dev-realm.json` and dev stack | Apply D9 (placeholder secret, exact redirect URI for the dev origin, back-channel URL to the API container, timeouts, ACR map, empty post-logout URIs). `.env.example` gets a dev-only `PM_WEB_CLIENT_SECRET`; the compose file passes it to Keycloak and the API. Dev origin uses `http://localhost` with the same `__Host-` cookie. Valkey runs `noeviction` and AOF | Task 3 |
| Keycloak image | The `pm-session-events` event listener (D12), built and pinned with the 26.8.2 image | Task 3 or its own task |
| Deployment targets (ADR-0012; ADR-0009 as the AWS reference) | Per provider: the single-origin mechanism, the ingress rule or allow-list/mTLS for `/api/auth/backchannel-logout` and `/api/auth/idp-events`, TLS to Valkey, a separate sessions Valkey with `noeviction` and AOF for client production, the 70 % memory alert, a key provider adapter, a secret source adapter, NTP | ADR-0012 and infra tasks |
| ADR-0004 amendment | Replace "The API validates JWTs and handles authorisation itself (ADR-0005)" with: "For the web app the API holds the OIDC session server-side (ADR-0011) and authorises per request; for mobile and integrations it validates JWTs. In both cases the API handles authorisation itself (ADR-0005)." Done by the leader, as an amendment note, since accepted ADRs are not rewritten | Leader |
| `docs/security/threat-model.md` | Mark D-03 decided by ADR-0011. Update T-01 control 5, T-10 controls 1 and 4, V3, V7 and V10 rows of §4.3; add the D-02 style deviation for v5.0.0-10.4.16; add the new assets (session store, `session_key` table, key provider) to A1 and A7; add the tests below to §5 | Leader or threat-model owner |
| `docs/product/modules/01-platform-core.md` | Record the proposed absolute lifetime (12 h), step-up window (5 min), session cap (5) and the `sensitive` role marking in the NFR table and the permission catalogue | Leader |

**Tests to add** (each names the check it proves; all run in CI job `test` unless noted):

| Test | Proves |
| --- | --- |
| End-to-end sign-in (Playwright, Chromium, against dev Keycloak on `http://localhost`): open app, redirect to Keycloak, sign in, land on the requested page, `GET /api/auth/session` shows the user, and no token appears in page storage, the DOM, or any response body | D1, D2 |
| Concurrent logins: two tabs start login at once, and a login and a step-up overlap; each callback finds its own `__Host-pm_tx_<h>` cookie and succeeds; a sixth concurrent start returns 429 | D1 |
| Login transaction: wrong `state`, reused transaction, missing cookie, expired transaction and wrong `nonce` each fail with the allow-listed code and create no session | D1 |
| `/login-failed` code map: an unknown or hostile `code` (for example one carrying Keycloak's `error_description`) renders the generic message and reflects nothing | D1 |
| Open-redirect: `return_to` of `//evil.test`, `https://evil.test` and `/\evil` is replaced with `/` | D1 |
| Cookie flags: the session cookie is named `__Host-pm_sid`, with `Secure`, `HttpOnly`, `Path=/`, `SameSite=Strict`, no `Domain`, and no `Max-Age` or `Expires`; the id is at least 256 bits and appears in no body or log; the same holds on `http://localhost` in Chromium | D3 |
| Email deep link: navigating from another site to `/projects/<id>` loads the page, and the SPA's `/api/auth/session` call is authenticated | D3 |
| CSRF rejection: a cookie-authenticated `POST` without `X-PM-CSRF`, with a wrong `Origin`, with `Sec-Fetch-Site: cross-site`, or with no `Origin` and no `Sec-Fetch-Site` returns `403 CSRF_REJECTED`; the same request with all three correct succeeds; a state-changing `GET` fails the route-metadata check | D4 |
| Session fixation: a session id planted before login is not accepted afterwards; the id after the callback differs from any earlier cookie, and the old session is destroyed; step-up also rotates the id | D2, v5.0.0-7.2.4 |
| Lifetimes: idle expiry at 30 minutes without activity, absolute expiry at 12 hours with continuous activity, the store expiry set and never extended past the absolute limit (fake clock); clock leeway above 60 is refused at start-up | D5, D13 |
| Refresh: rotation stores the new refresh token; two concurrent requests cause one refresh call; the lock outlives the call timeout; a stale `rev` is refused by the fencing check; a simulated crash between rotation and the write forces a re-login; `invalid_grant` destroys the session and returns `SESSION_EXPIRED`; a Keycloak 5xx returns `IDENTITY_PROVIDER_UNAVAILABLE` | D5 |
| Step-up: a stale `authTime` or low `acr` returns `STEP_UP_REQUIRED`; after step-up the policy passes; a callback with a different `sub`, an `acr` below the requested level, or an `auth_time` earlier than the transaction start is refused with `STEP_UP_NOT_SATISFIED` and leaves the old session intact | D1, D5, ST-14 |
| Logout: after `POST /api/auth/logout` the old cookie returns `401`, the store keys are gone, and the response carries `Clear-Site-Data`; no ID token or `id_token_hint` appears in any URL or response; when the Keycloak call fails the local session is still destroyed, the response says `idpLogout: failed`, and `auth.logout` is audited with `idp=failed` | D6 |
| Back-channel logout: a valid token revokes by `sid`; by `sub` alone revokes all that user's sessions; each of these returns `400` and changes nothing: bad signature, wrong `aud`, wrong `typ`, missing `events`, a `nonce` present, old `iat`, replayed `jti`; the path is unreachable from outside in a staging check of each provider | D6, v5.0.0-10.5.5 |
| **Keycloak 26.x integration, UNVERIFIED until run:** the `typ` header Keycloak 26.8.2 puts on its logout token is accepted by our check (`logout+jwt`); an **admin kill** (console session termination and user disable) does or does not send a back-channel logout, and the recorded result sets the heartbeat assumption of D5; replay of an old refresh token | D5, D6 |
| Identity linking: an admin cannot create or update a user with an `identity_id` (the field is not accepted); an admin-created user is unlinked and absent from every `tenants_for_identity` result; accepting an invitation links the user to the accepting token's `sub` only, and writes `users.identity_id` and the `identity_tenant` row in one transaction (a forced failure of either rolls back both); a reused, expired, wrong-tenant or wrong-user invitation token is refused; the token is stored only as a SHA-256 hash; no code path links or merges by email; a tenant that is poisoned in a test (user row pointing at a victim's identity without the holder's acceptance) does not appear in the victim's picker | D7, T-11 |
| Project picker: after login `GET /tenants` returns every project the identity participates in across two tenants, each with the organisation's party type, read under each tenant's RLS and never from a cross-tenant table; picking a project sets `activeTenantId` and `activeProjectId`; a `projectId` outside the named tenant, or one the identity does not participate in, is refused; a switch rotates the session id | D7, L-038 |
| Identity discovery: `pm_app` cannot `SELECT` from `identity_tenant` directly; `tenants_for_identity` returns only tenant ids and only for the given identity; `host_tenant_for_project` returns `NULL` for an unknown project and for a project whose host tenant the identity is not indexed for, and the two cases look the same; deleting a user row removes the index row in the same transaction; the picker shows tenant names read under each tenant's RLS; a switch to a tenant where the identity has no active user row is refused; a switch rotates the session id, keeps `createdAt`, and returns `STEP_UP_REQUIRED` when a role in the target tenant needs it | D7 |
| Tenant context: an identity with user rows in two tenants uses both in one session (two tabs); a tenant header for a non-member tenant returns `TENANT_NOT_ALLOWED`; a header that disagrees with the project's host tenant returns `TENANT_CONTEXT_MISMATCH`; the session record holds `activeTenantId` but no role list and no permission cache | D7 |
| Guard separation: valid cookie plus bearer for another user acts as the bearer's user; `Bearer garbage` plus a valid cookie is `401`; a token with `azp=pm-web` or without `pm-api` audience is refused on the bearer path; an unmarked route with no credentials is `401` | D8 |
| Problem codes: a lint or test fails if the auth-session module uses an inline code string that is not in `PROBLEM_CODES`; unauthenticated requests return `UNAUTHORIZED`; every new code has its status; the `/login-failed` vocabulary is a separate constant and is not Problem Details | D1, D10 |
| Realm export test: parse the realm import and assert D9 (confidential, implicit off, exact redirect URI with no `*`, empty post-logout URIs, placeholder not a literal secret, back-channel on, timeouts, ACR map) | D9 |
| Secret hygiene: the gitleaks job passes; a log-redaction test shows no token, cookie value, `state`, `nonce` or client secret in output | D2, D9 |
| Valkey down: with the store stopped, a cookie request, `/login` and `/callback` return `503` with Problem Details, never `401` or an anonymous response; no handler runs | D2 |
| Rate limits: exceeding the per-IP and per-client limits on `/login`, `/step-up`, `/callback` and `/session` returns `429 RATE_LIMITED` with `Retry-After`; the pending-transaction cap returns `503 LOGIN_BUSY`; a store outage makes the limiter fail closed | D11 |
| Memory alert: a metric test shows the 70 % threshold fires, and a rejected write raises the `error` alert | D11 |
| Data keys: with the database behind a **transaction pooler** (no session-level locks), two replicas starting together create exactly one first key through the partial unique index and `ON CONFLICT DO NOTHING`, and two concurrent rotations create exactly one new active key; a rotated DEK still decrypts records written under the previous `kid`; a record under a purged `kid` is destroyed and audited `key_missing`; **restart and multi-replica**: replica B decrypts a record written by replica A, a restarted instance decrypts a record written before the restart, and two replicas starting together create exactly one first key | D2 |
| Audit and rate-limit coverage: for **every** endpoint of D1 there is a test that it has a rate limit that returns `429` and an audit event (`auth.login.started`, `auth.sessions.listed`, `auth.tenants.listed`, `auth.tenant.switched`, `auth.rate_limited` and the rest); refresh failures are audited, refresh successes are counted by `auth_refresh_total` and not audited; a refresh is attempted at most once per `nextRevalidateAt` and never concurrently | D5, D11 |
| Audit events: each event of the D11 table is emitted with the listed fields, none contains a token, cookie, code, `state` or `nonce`, and the unauthenticated-trigger events are capped per `ipHash` per minute | D11 |
| Session cap: a step-up with five other sessions open keeps the current session and evicts nobody; the sixth login evicts the oldest session other than the one just written, audits `auth.session.revoked(cap_exceeded)`, and the evicted browser gets `401 SESSION_REVOKED`; the device list shows 5 sessions with `current` set once; revoke one and revoke all others need a recent authentication | D12 |
| Credential change: after a password or MFA change event (signed `idp-events` call and the application-initiated action path) all other sessions of that user are gone and the current one survives; user disable removes all; a role marked `sensitive` removes all; an unsigned, stale or replayed `idp-events` call is refused | D12 |
| Streams: a WebSocket upgrade or SSE connect with a foreign or missing `Origin` is refused; a connection with a valid session works; revoking the session (logout, cap, back-channel) closes the stream on every replica; the stream closes at the idle or absolute deadline | D13 |

### Sources and verification

Every external claim above was checked against the source below. Access date for all of them: **2026-12-07**. Anything not listed, or marked UNVERIFIED in the text, was not confirmed.

| Source | URL | What was verified |
| --- | --- | --- |
| IETF draft-ietf-oauth-browser-based-apps-27 (6 July 2026, Internet-Draft, status "Best Current Practice" intended) | <https://www.ietf.org/archive/id/draft-ietf-oauth-browser-based-apps-27.txt> | Sections 5, 6.1.2, 6.1.3: BFF MUST be a confidential client and use the authorization code grant; cookie guidance (Secure, HttpOnly, SameSite=Strict SHOULD, path `/`, no Domain, `__Host-Http-` SHOULD); server-side sessions note; CSRF custom-header and double-submit text |
| OWASP ASVS 5.0.0, CSV at tag v5.0.0 | <https://github.com/OWASP/ASVS/tree/v5.0.0> (file `5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.csv`) | Every `v5.0.0-` ID in this ADR exists with the cited meaning; the lookup is pasted in the PR |
| MDN, `Set-Cookie` | <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie> | `Secure` ignored on localhost; `__Host-` prefix rules |
| MDN browser-compat-data, `Set-Cookie` | <https://github.com/mdn/browser-compat-data/blob/main/http/headers/Set-Cookie.json> | Safari note and WebKit bug 281149 |
| W3C Secure Contexts (CRD, 10 November 2023) | <https://www.w3.org/TR/secure-contexts/> | `localhost`, `*.localhost` and `127.0.0.0/8` are "Potentially Trustworthy" |
| Test run for this ADR (Chromium 158.0.8127.88, Playwright) | not committed; the script and output are in the PR description | `__Host-` `Secure` cookie accepted and returned on `http://localhost` and `http://127.0.0.1` |
| Keycloak Server Administration Guide | <https://www.keycloak.org/docs/latest/server_admin/index.html> | Confidential clients, back-channel logout settings, "Revoke Refresh Token", session timeouts, ACR-to-LoA step-up, application-initiated actions (`kc_action`), two built-in event listeners |
| Keycloak, Securing applications, OIDC layers | <https://www.keycloak.org/securing-apps/oidc-layers> | Logout endpoint can be called directly with refresh token and client credentials, labelled non-standard legacy and not recommended |
| Keycloak, Importing and exporting realms | <https://www.keycloak.org/server/importExport> | `${VAR}` placeholders resolve from environment variables |
| OpenID Connect Back-Channel Logout 1.0 (Final, errata set 1) | <https://openid.net/specs/openid-connect-backchannel-1_0.html> | `typ` `logout+jwt` recommended; `sub` or `sid` required; `nonce` prohibited; `sid` also in ID tokens |
| OpenID Connect RP-Initiated Logout 1.0 (Final) | <https://openid.net/specs/openid-connect-rpinitiated-1_0.html> | `id_token_hint` is RECOMMENDED (not used here, D6) |
| RFC 8252 (BCP 212), OAuth 2.0 for Native Apps | <https://www.rfc-editor.org/rfc/rfc8252.txt> | External user-agent; PKCE MUST be supported for native clients |
| Render, Key Value | <https://render.com/docs/key-value> | `noeviction` is a selectable maxmemory policy; paid instances have disk-backed persistence (journal plus snapshot mode), free instances do not |
| BullMQ, Going to production | <https://docs.bullmq.io/guide/going-to-production> | `noeviction` required; AOF persistence advised |
| Valkey, persistence and eviction | <https://valkey.io/topics/persistence/>, <https://valkey.io/topics/lru-cache/> | AOF description; `noeviction` behaviour |

## Amendment 1 (2026-12-22): a logout token that ends nothing is logged, not audited

D11 says every processed back-channel logout token is audited. A valid token that names no live session is now written to the log at `info`, with what it named (`sid` or `sub`), and no audit event. The provider posts such a token for every sign-out of our own, because D6 destroys the local session before it calls the provider; auditing it would add a second event to each sign-out. A token that ends a session is audited as before (`auth.session.revoked` and `auth.backchannel.accepted`), and a refused one as `auth.backchannel.rejected`.

## Amendment 2 (2026-12-22): a step-up asks with `max_age=0`

D5 says the step-up transaction sends `max_age`; the value is `0`. The callback accepts a step-up only when `authTime` is not older than the start of that transaction, and any larger value lets the provider answer from an earlier authentication, which would then be refused. The level asked travels as `acr_values`. The `maxAuthAgeSeconds` of an endpoint is judged by the API against `authTime`; it is not sent to the provider.
