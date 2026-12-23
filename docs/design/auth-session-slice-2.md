# Auth-session slice 2 (design note, draft)

Builds on ADR-0011 and slice 1 (#198). Binding rules: RULINGS §12 to §14. Order 2a to 2f approved by the leader; 2d may go earlier.

## Ending provider sessions (done in 2a-1; retry still open)

A revoked, evicted or replaced session ends here first, then at the identity provider with its
stored refresh token. A provider failure is logged at error level with the session prefix and is
**not retried yet**. The retry entry is to live, encrypted, in the session store and to expire
with the provider's session. Refresh tokens are never stored in the database, so they never
travel in an outbox payload (RULINGS §16).

## 1. Finding first: a session opens no business route yet

`PolicyGuard` reads the request principal, and no production code set it when this was written (the sign-in guard does now). ADR-0011 D8 (one guard, two credential paths) is not built. It is slice 2a, and every web screen depends on it.

## 2. Slices, in order

| PR                           | Delivers                                                                                                                                                                                               | Needs      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| 2a-1 Principal               | Section 2.1: the session cookie becomes the request principal and scope                                                                                                                                | #198, #161 |
| 2b Picker                    | A project picker; `displayName`, `locale`, permissions. No tenant list or switch (one tenant per installation, RULINGS §13). A person in two organisations chooses one explicitly, kept in the session | 2a-1       |
| 2c-1 Invitation              | Section 4, with a sign-in against a real Keycloak in CI. The invitation and role screens ask for discipline and area, with "whole project" as a visible choice and no default                          | 2a-1, #162 |
| 2c-2 First administrator     | The one-time, audited operator command                                                                                                                                                                 | 2c-1       |
| 2e-1 Token life              | Refresh and back-channel logout                                                                                                                                                                        | 2a-1       |
| 2a-2 Bearer and revalidation | The mobile bearer path (both credentials refused); periodic revalidation                                                                                                                               | 2a-1       |
| 2e-2 Step-up                 | `idp-events` and step-up                                                                                                                                                                               | 2e-1       |
| 2f Operations                | Managed key adapter (production cannot start without it), rotation, memory alert, streams                                                                                                              | 2e-1       |

The one-tenant guard (section 5) is built by its own slice, outside this plan.

The demo sandboxes are the only place with several tenants: the persona entry creates that session itself.

### 2.1 The request principal (2a-1)

`PolicyGuard` asks one `PrincipalSource` for the caller before it decides. The port lives in `platform/authz` and the auth-session module provides it. Where the module is off, every guarded route answers 401.

**The project comes from the route path** (`/projects/{projectId}/...`). No header or body names it.

Per request, in this order: an `Authorization` header is refused until 2a-2; unsafe methods pass CSRF; the session must be active (one store read and touch); then one transaction bound to the session's tenant runs up to **four indexed reads**: the user; the seat with its participation and the membership of the participation's organisation; the role keys; and the paths of the locations the roles name, if any. Nothing is cached, so removal and suspension apply on the next request.

| Caller                                                                                                                                | Answer                                 |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| No live user row (removed from the installation)                                                                                      | Session revoked (`user_disabled`), 401 |
| Seat removed on one project                                                                                                           | 404 there; other projects unaffected   |
| Session store or database unreachable                                                                                                 | 503; the session is kept               |
| Unknown, malformed or other tenant's project; no seat; no live membership; participation `invited`, `removed`, deleted or record only | 404, identical in every case           |
| Participation `suspended`, read                                                                                                       | As the roles allow                     |
| Participation `suspended`, write                                                                                                      | 403 `FORBIDDEN`                        |
| Route that names no project                                                                                                           | 403                                    |

A user has at most one seat on a project (a unique index), so a project route never needs a choice and rights are never merged.

**Party type.** The principal carries the class and the type id of the participation row. The policy refuses a type without an entry in `PARTY_TYPE_NARROWING`, so each type that can sign in has one.

**Suspended is read only, enforced twice.** The principal carries the participation state: the policy refuses every action that is not read-like, `download` or `export`, and the guard refuses unsafe methods. A test walks every guarded unsafe route of the running application, so a new route cannot forget it. A download or export by a suspended party is written to the tenant audit chain first; if that fails, nothing is handed out.

**One factory binds the party settings.** Only it may build a scope that sets `app.party_org_id`, `app.participant_id` or principal keys. A fitness test allows `withScope` only with that scope or in the named system contexts (relay, worker, timers, device ingest). Services that build their own scope today (device registry) take the request's.

**Principal keys**, sorted and without duplicates: `participant:<id>`, `user:<id>` and one `role:<participant id>:<role key>` per role applied (at most 62). The participation id keeps a grant to one company's role closed to another company's.

**Role conditions.** `abacConditions` is `{ disciplines?: "all" | [codes], locations?: "all" | [location node ids] }`. Node ids are stored because moving or renaming a location rewrites its path; the principal resolves them on every request. `"all"` lifts the condition, also for a record with no discipline or location. Assigning a role that carries A3 or A4 without its value is refused (`ROLE_CONDITIONS_INCOMPLETE`). A stored value that cannot be applied, or a location list with no live node left, gives the role nothing.

**Fail closed, and still open:** unknown role keys and unusable conditions are ignored and logged once per process and role; no principal is marked host tenant or has clearances; routes that find their project through a record (attachments) need a resolver of their own.

### 2.2 What the web reads (2b)

| Route                            | Answers                                                                                                                                            |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /auth/session`              | `displayName`, `locale`, the caller's `organisations` (never one on record only), and `organisationId`: the only one, or the one chosen, else null |
| `GET /auth/projects`             | The seats of that company that give access, with `partyType` and `suspended`; empty while none is chosen                                           |
| `GET /auth/projects/{projectId}` | The same for one seat, plus `organisationId` and `permissions`; 404 for any project that is not the caller's                                       |
| `POST /auth/organisation`        | Chooses among the caller's own companies; CSRF checked; kept in the session                                                                        |

The picker and the guard use the same factory, so the picker never offers what a route would refuse. The choice of company filters what is listed and adds no right: a project route never needs it (section 2.1).

**Two companies, web rules.** A project fixes the company (one seat per person and project), so the server cannot mix two companies' records. The screens must keep that visible:

- a project screen shows the company of the project (`organisationId` of its detail), other screens the chosen one;
- cached data and drafts are keyed by company and project;
- after a change of company the web drops its cache and leaves the project screen;
- "mark all read" sends the company the screen showed, and a mismatch answers 409.

`permissions` cover grants, party, scope, suspension and explicit denies, not the conditions of a single record. They decide what the screens show; every request is still decided on its own.

## 3. Portals (RULINGS §14)

The portal is a look and a destination, so the API does not take it.

- The web keeps the sign-in page choice in `sessionStorage` and sends an ordinary `return_to`.
- After sign-in the web reads `partyType` of the chosen project from `GET /auth/projects`: `developer` is the client side, `consultant` the consultant, `contractor` the main contractor.
- If the choice differs, the web says so and opens the account's own portal.
- No API route, policy, session field or log line holds the choice. A test sends it as a header and a query and gets the same answer.

## 4. Invitation acceptance

Today an unlinked person ends at `IDENTITY_NOT_LINKED`, and `acceptInvitation` has no route. It also needs an `identityId`, and slice 1 has no way to create one (no `ensure_identity`, RULINGS §12).

1. The invitation link carries the token in the URL fragment, so no server or proxy logs it.
2. `POST /auth/invitations/preview` `{token}` returns the tenant and organisation names, so the person sees who invites before signing in.
3. `POST /auth/invitations/start` `{token}` (CSRF header and origin) stores the tenant id and the token hash in the login transaction and returns the authorisation URL.
4. The callback, after verifying the ID token, runs one transaction: lock the user, create the identity and consume the invitation (both inside `identity_for_invitation`), link the user, register the tenant. Any failure leaves nothing.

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

The token is a bearer secret bound to the invited address. It stays single-use and 7 days long (the first administrator's 72 hours, RULINGS §28, with 2c-2).

**What acceptance does not do yet.** It creates the identity and links it to the user. The role, the membership and the seat that an invitation gives on acceptance, with `role_key`, come with 2c-1.

**As built.** The invitation sign-in asks the provider to authenticate again (`prompt=login`, `max_age=0`, and an `auth_time` check), so a browser the provider remembers cannot accept for someone else. A dead invitation (used, replaced, expired, its user removed or its data key destroyed) gets the one refusal at preview, start and acceptance. Removing a user revokes the live invitation. The user's row is locked before the invitation, on issue, acceptance and removal.

## 5. One-tenant guard (RULINGS §13)

- A definer `tenant_count()` owned by a new `NOLOGIN` role, in the registry and both role scripts.
- Outside the `local` and `demo` profiles the API refuses to serve on a count above one. It checks at start, beside the runtime-role guard, and in readiness, so a second row added later is seen.
- Creating a second tenant is refused in the database, not only in the service.
- Client name, release version and commit go into health output for signed-in administrators and into every log line.

## 6. What P-WEB2 needs from this module

Ready in slice 1:

- `GET /auth/login?return_to=` as a navigation, and `/login-failed?code=` with `LOGIN_FAILED_CODES` (the web needs that page).
- A refused sign-in or step-up navigation is redirected into the app (`/login-failed`, or the page asked from with `step_up=failed` or `step_up=wait&retry_in=`), never answered with JSON.
- `GET /auth/session`, `POST /auth/logout`, the device list and revoke.
- On every unsafe request: `X-PM-CSRF: 1`, same origin, cookies sent. No `Authorization` header.
- `401 SESSION_EXPIRED` or `SESSION_REVOKED` sends the user to sign in. `503` is an error to show, never "signed out".
- Development: the Vite proxy already keeps `/api` same-origin; set `PUBLIC_ORIGIN` to the web origin.

Blocking P-WEB2:

- **2a**, or no business call works with the cookie.
- **2b**, for the picker, the display name (`use-session.ts`), the portal and the permissions (the web shell denies all until it has them).

Not blocking the swap: 2c (needs one web page later), 2d, 2e, 2f. Step-up screens wait for 2e.

## 7. What the web designs still need from sign-in and the project shell

Compared on `main` after #258: `document-control-web.md`, `people-web.md` and this note against the registered routes. Module routes (registers, work items, staff records) belong to their modules and are not listed.

| Id  | Gap                                                                                                       | Effect                                                                                                                                             | State                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| G-1 | `/auth/projects` returned no project code, which the project switcher shows                               | The switcher cannot show it                                                                                                                        | Closed: `code`, null for a project without one                                             |
| G-2 | A route that names no project answers 403 (section 2.1), and no table holds a role outside a project seat | `/v1/compliance/*` and `/v1/organisations/{organisationId}/*` refuse every signed-in person, and the shell has no permissions for app-wide screens | Open, needs a ruling (below)                                                               |
| G-3 | No step-up or recent re-authentication                                                                    | Submit and stamp cannot meet "fresh within 5 minutes"                                                                                              | Planned as 2e-2, after 2e-1                                                                |
| G-4 | `/v1/attachments*` named no project, so it answered 403 (section 2.1, "resolver of their own")            | No upload or download from the browser                                                                                                             | Closed by attachments slice 2: the routes are under `/v1/projects/{projectId}/attachments` |

**G-2, proposed.** A table `organisation_member_roles` (membership, role key from a closed list of organisation-level roles, tenant row security). A route that names no project resolves the roles of the chosen company's membership; an `organisationId` in the path must be that company. `GET /auth/session` returns the permissions those roles hold. Roles are granted by the operator command (2c-2) and by invitations (2c-1), never by an open route.

Three questions decide it, and none is answered in a design:

1. Which roles may be held at organisation level, and which of them only by the host organisation (`tenant_admin`)?
2. Which party type narrows such an action? A company has a type per project appointment, and the policy refuses a principal without one.
3. When is the principal marked as the host tenant? Today none is.

## 8. What signing takes from sign-in (port, built in 2e-2)

A module never reads the session or a token. It declares what it needs and gets back the facts for its evidence. The port lives in `platform/authz`; the auth-session module provides it.

```ts
/** What an action demands of the sign-in behind it (ADR-0011 D5). */
export interface AuthenticationLevel {
  readonly minAcr: 'pm-password' | 'pm-mfa';
  readonly maxAgeSeconds: number; // signing: 300, configurable per template
}

/** What the server session knows. Every value comes from a validated ID token, none from the request. */
export interface SessionAuthentication {
  readonly authTime: Date;
  readonly acr: string;
  readonly amr: readonly string[]; // empty when the provider sends none
  readonly issuerClass: 'platform';
  readonly sidHash: string;
  /** Server-made `detail.eventId` of the `auth.login.success` or `auth.stepup.reauthenticated` event. */
  readonly eventId: string;
}

export interface StepUpCheck {
  /** Returns the facts, or throws `401 STEP_UP_REQUIRED` with `acr` and `maxAge`. Fails closed. */
  require(request: PrincipalRequest, level: AuthenticationLevel): Promise<SessionAuthentication>;
}
```

- A route may also carry `@RequireStepUp(level)`. The guard runs it after the permission decision, so a caller who may not act learns nothing about step-up.
- The service call is for a level that depends on the record, such as a signature template. Call it inside the request that writes, and store what it returns with the evidence.
- `eventId` is the record id of an `auth_event` entry in the audit chain of the tenant acted for. A session whose event is in no chain, or in another tenant's, answers `STEP_UP_REQUIRED`.
- `sidHash` is the whole session hash, the same form that audit entry hashes.
- A bearer caller and a request without a session are refused. The server never replays the refused request.
