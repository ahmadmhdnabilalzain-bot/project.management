# Auth-session slice 2 (design note, draft)

Builds on ADR-0011 and slice 1 (#198). Binding rules: RULINGS §12 to §14. Order 2a to 2f approved by the leader; 2d may go earlier.

## 1. Finding first: a session opens no business route yet

`PolicyGuard` reads the request principal, and no production code sets it. ADR-0011 D8 (one guard, two credential paths) is not built. It is slice 2a, and every web screen depends on it.

## 2. Slices, in order

| PR | Delivers | Needs |
| --- | --- | --- |
| 2a-1 Principal | Section 2.1: the session cookie becomes the request principal and scope | #198 |
| 2a-2 Bearer and revalidation | The mobile bearer path (both credentials refused); periodic revalidation of sessions | 2a-1 |
| 2b Picker | `GET /auth/tenants`, `POST /auth/tenant` (rotates the session id), `displayName`, `locale` and permissions | 2a-1 |
| 2c-1 Invitation | Section 4, with a sign-in against a real Keycloak in CI | 2a-1, #162 |
| 2c-2 First administrator | The one-time, audited operator command | 2c-1 |
| 2d Tenant guard | Section 5. Independent | main |
| 2e-1 Token life | Refresh and back-channel logout | 2a-1 |
| 2e-2 Step-up | `idp-events` and step-up | 2e-1 |
| 2f Operations | Managed key adapter (production cannot start without it), rotation, memory alert, streams | 2e-1 |

### 2.1 The request principal (2a-1)

`PolicyGuard` asks one `PrincipalSource` for the caller before it decides. The port lives in `platform/authz`, and the auth-session module provides it, so platform code imports no module and the order of guards never matters. Where the module is off, nothing sets a principal and every guarded route answers 401, as before.

For each guarded request, in this order:

1. An `Authorization` header is refused with 401 until 2a-2; it never falls through to the cookie (ADR-0011 D8).
2. Unsafe methods pass the CSRF check (D4) before the session store is read.
3. The session must be active (idle and absolute limits).
4. The tenant is the session's active tenant. An installation serves one tenant (RULINGS §13), so no project-to-tenant index is needed: a project of another tenant is invisible under RLS.
5. The user row, the seat on the project named by the route, its participant, its organisation membership and its roles are read under RLS **on every request**. Nothing about permissions is cached in the session.

| Finding | Answer |
| --- | --- |
| No live user row for the identity | The session is revoked (`user_disabled`), 401 |
| No tenant chosen, or a route that names no project | 403 |
| Project id malformed or unknown, no seat, participant not `active`, membership not `active` | 404, the same for all (D-04) |
| A record-only party (`subcontractor`, `supplier`) | 404 (L-061) |

The request also carries a `RequestScope` (tenant, project, party organisation, participant, keys `user:<id>` and `participant:<id>`) for `withScope` and record grants.

**Fail closed, and still open:**

- A role key the catalogue does not know is ignored.
- A role with any `abacConditions` is ignored: no value format is defined yet, and ignoring a condition would widen access. A later slice defines the format.
- `role:` principal keys are not sent: what the id names is not settled.
- No principal is marked host tenant and none has clearances: the schema records neither.
- Tenant-level roles have no table, so routes without a project answer 403. Routes that find their project through a record (attachments) need a resolver of their own.

## 3. Portals (RULINGS §14)

The portal is a look and a destination, so the API does not take it.

- The web keeps the sign-in page choice in `sessionStorage` and sends an ordinary `return_to`.
- After sign-in the web reads `partyType` of the chosen project from `GET /auth/tenants`: `developer` is the client side, `consultant` the consultant, `contractor` the main contractor.
- If the choice differs, the web says so and opens the account's own portal.
- No API route, policy, session field or log line holds the choice. A test sends it as a header and a query and gets the same answer.

## 4. Invitation acceptance

Today an unlinked person ends at `IDENTITY_NOT_LINKED`, and `acceptInvitation` has no route. It also needs an `identityId`, and slice 1 has no way to create one (no `ensure_identity`, RULINGS §12).

1. The invitation link carries the token in the URL fragment, so no server or proxy logs it.
2. `POST /auth/invitations/preview` `{token}` returns the tenant and organisation names, so the person sees who invites before signing in.
3. `POST /auth/invitations/start` `{token}` (CSRF header and origin) stores the tenant id and the token hash in the login transaction and returns the authorisation URL.
4. The callback, after verifying the ID token, runs one transaction: create the identity, consume the invitation, link the user, register the tenant. Any failure leaves nothing.

**Ruled (leader): `identity_for_invitation`,** a definer under R10 owned by `pm_identity`:

- creates or links an identity only for a live, unexpired, unused invitation, and consumes it in the same transaction;
- compares the token by hash, and needs the provider's verified e-mail address to match the invited one;
- `pm_identity` gets `SELECT` on the needed columns of `user_invitations` only;
- every refusal looks the same to the caller; the audit trail and a metric know the reason, without the token or address;
- two acceptances at the same moment are tested: one wins.

**What this needs that main does not have:**

- `user_invitations.email_hash`, a keyed hash of the invited address. No address is stored, as `users` holds none. Issuing an invitation takes the address;
- `user_invitations.organisation_id` and `role_key`: an invitation names an organisation with a login class, and a role;
- the ID token must carry `email` and `email_verified`; an unverified or missing address is a refusal. The realm export is checked in the same slice.

**Ruled for 2c:**

- One shared function normalises the address (trim, Unicode NFC, lower case of both parts), tested from the issuing and the accepting side.
- The hash uses its own purpose key through the P-KEY port (#162) and stores the key id, so rotation leaves live invitations valid until they expire. 2c therefore also needs #162.
- The address lives only in the outgoing message: never in clear in an outbox payload, a log or the audit trail.
- `organisation_id` and `role_key` are checked again at acceptance, since the organisation may have become record-only or been suspended.
- A provider that sends no verified address gets a refusal with a clear operator message. There is no fallback.

The match is an extra condition on an invitation. It never finds or merges an identity by address, which ADR-0011 D7 forbids.

**Record-only parties.** `subcontractor` and `supplier` never get a login. The class is refused when the invitation is issued (from its organisation), again inside the definer, and when a user is seated on a record-only participant.

**Members without a seat** (the first administrator, HR, finance) may be invited, and see no project data. The installation's very first administrator comes from a one-time, audited operator command, never an open route. It refuses to run when an administrator exists.

The token is a bearer secret bound to the invited address. It stays single-use and 14 days long.

## 5. One-tenant guard (RULINGS §13)

- A definer `tenant_count()` owned by a new `NOLOGIN` role, in the registry and both role scripts.
- Outside the `local` and `demo` profiles the API refuses to serve on a count above one. It checks at start, beside the runtime-role guard, and in readiness, so a second row added later is seen.
- Creating a second tenant is refused in the database, not only in the service.
- Client name, release version and commit go into health output for signed-in administrators and into every log line.

## 6. What P-WEB2 needs from this module

Ready in slice 1:

- `GET /auth/login?return_to=` as a navigation, and `/login-failed?code=` with `LOGIN_FAILED_CODES` (the web needs that page).
- `GET /auth/session`, `POST /auth/logout`, the device list and revoke.
- On every unsafe request: `X-PM-CSRF: 1`, same origin, cookies sent. No `Authorization` header.
- `401 SESSION_EXPIRED` or `SESSION_REVOKED` sends the user to sign in. `503` is an error to show, never "signed out".
- Development: the Vite proxy already keeps `/api` same-origin; set `PUBLIC_ORIGIN` to the web origin.

Blocking P-WEB2:

- **2a**, or no business call works with the cookie.
- **2b**, for the picker, the display name (`use-session.ts`), the portal and the permissions (the web shell denies all until it has them).

Not blocking the swap: 2c (needs one web page later), 2d, 2e, 2f. Step-up screens wait for 2e.
