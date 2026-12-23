# auth-session

The browser session module (ADR-0011, slice 1): sign-in as a confidential OIDC
client, a server-side session behind an opaque cookie, logout, and the device
list. Routes are written as `auth/*` and served under the global `/api` prefix.

The module is registered only when the browser-session settings are present
(`config.auth !== null`); see `docs/decisions/0011-browser-session-model-bff.md`
for the design and the "Not in this slice" list below for what is missing.

## Layout

| Path                 | Role                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `domain/`            | Pure rules with no I/O: ids and hashing, store keys, cookies, CSRF, `return_to`, JWT verification, the session record schema. |
| `ports/`             | Interfaces the module depends on: `SessionStore`, `SessionKeyProvider`, `OidcClient`, `AuthAuditSink`.                        |
| `adapters/`          | Implementations: Valkey and in-memory stores, local key provider, Keycloak client, log-based audit sink.                      |
| `repositories/`      | Postgres access: wrapped data keys (`session_key`), identity lookups (definer functions).                                     |
| `services/`          | Behaviour: session lifecycle and cap, login and logout flows, rate limiting, audit with caps, data keys.                      |
| `auth.controller.ts` | HTTP only: cookies, headers, redirects. Every handler is `@Public()` and checks its own credentials.                          |
| `testing/`           | A fake identity provider and an in-memory wiring of the whole flow, for tests.                                                |

## Troubleshooting

- **Every request returns 503 `SESSION_STORE_UNAVAILABLE`.** The session store is
  unreachable or full. Check `SESSION_VALKEY_URL`, that the server runs
  `maxmemory-policy noeviction`, and the `Session store connection error` log line.
  The module never treats this as "signed out".
- **503 `SESSION_KEY_UNAVAILABLE` or a login ending at `SESSION_STORE_UNAVAILABLE`.**
  The key provider could not unwrap the data key. Check `SESSION_LOCAL_KEK` is the same on every replica.
- **Redirected to `/login-failed?code=...`.** The code names the step that failed
  (see `LOGIN_FAILED_CODES` in `@pm/contracts`). The log line `Login callback failed`
  carries the internal reason, never shown to the browser.
- **A sign-in or step-up link is refused** (429, or a busy or failing store). A page navigation
  is redirected into the app, never left on JSON: `/login-failed?code=...` for sign-in, and for
  step-up its page with `step_up=wait&retry_in=<minutes>` or `step_up=failed`. The log line
  `Sign-in navigation refused` carries the error; a failure of ours is logged as
  `Sign-in navigation failed` and counted in `pm.auth.failures`. Other callers get the problem response.
- **`INVITATION_INVALID`, or 422 on an invitation route.** The person is told only that the
  invitation cannot be used. Why is in the tenant's audit log (action
  `invitation.refused.<reason>` on the invitation), the metric `pm.auth.invitation.refused` and the
  log line `Invitation refused`: `address_mismatch` or `no_verified_address` point at the account
  the person signed in with; `used`, `revoked`, `expired` or `data_key_unavailable` at the link;
  `authentication_not_new` at a provider that ignored `prompt=login`. An unknown token is only
  counted and logged.
- **`IDENTITY_NOT_LINKED`.** The signed-in person has no identity row or no tenant.
  Tenants are linked only when an invitation is accepted (ADR-0005 Amendment 1).
- **A device was signed out unexpectedly.** The browser's next request returns
  401 `SESSION_REVOKED`; the audit log has `auth.session.revoked` with the reason
  (`cap_exceeded` after a sixth sign-in, `device_list` after a revoke).
- **Auth events.** Each event is one structured log record with `audit: true` and the
  event name in `event`. They carry `sidHash` (8 hex characters), `ipHash` and
  `requestId`, never tokens, cookies, codes or state.

## Staying in step with the identity provider

- **Refresh** (`services/session-revalidation.service.ts`). 30 seconds before the access token expires,
  one request refreshes it and the others wait. `invalid_grant` ends the session. An unreachable
  provider is tolerated until the token expires, then every session route answers 503
  `IDENTITY_PROVIDER_UNAVAILABLE`; the session is kept. Look for the audit event `auth.refresh.failure`.
- **Back-channel logout** (`POST /api/auth/backchannel-logout`). In the realm, on the API's client, set
  the back-channel logout URL to the API's **internal** address with that path, and turn "Backchannel
  logout session required" on. The web edge answers 404 for it. With the Helm chart, set
  `networkPolicy.identityProviderFrom` so the provider can reach the API pods. A refusal is logged
  with its reason and audited as `auth.backchannel.rejected`.
- **A lost logout call.** The provider does not send it again. The session then ends at its next
  refresh, which the provider refuses: within the life of the access token (5 minutes).
- **Known limits.** A logout token naming only a `sid` ends the one session the index holds for it
  (Keycloak sends `sub` too, which ends all of them). A logout that arrives between the code
  exchange and the creation of our session finds nothing, and is caught at the first refresh, within
  five minutes. When one sign-in has taken over the provider session of
  another, a later sign-out whose provider call fails, while a refresh of the replaced session is
  still in flight, leaves that provider session to end by its own idle limit.

## Step-up (ADR-0011 D5)

A module asks `StepUpCheck` (`platform/authz`), or marks a route `@RequireStepUp(level)`. A
session that falls short gets `401 STEP_UP_REQUIRED` with `params.acr` and `params.maxAge`; the
web app says why and then navigates to `GET /api/auth/step-up?acr=&return_to=`
(`apps/web/src/features/auth/step-up-prompt.tsx`). The provider asks for the
credentials again (`max_age=0`), and the callback raises the session only when it is the same
person, at least at the level asked, authenticated after the step-up started, and the old
session still lives. Otherwise it changes nothing and redirects to the page it started from
with `step_up=failed`. A step-up that is refused before it starts returns there too, with
`step_up=wait&retry_in=<minutes>` when waiting will help (`auth-navigation.ts`).
After the take-over nothing is allowed to keep the new cookie from the browser; a session being
stepped up is not evicted by the cap.
The new session keeps the old one's start and end.

- `services/session-raise.ts` swaps the two sessions: write the successor, append the audit row,
  take the old session over atomically. An ending of a session also ends its successors
  (`SessionService.successorsOf`), so a new way to end a session goes through `endHere`,
  `endRefused` or does the same.
- `StepUpCheck` accepts only a sign-in whose audit row is in the chain of the tenant acted for.
  The row is found by `record_type = 'auth_event'` and the event id.
- `@Public` and `@RequireStepUp` on one handler stop the application at start-up.

- The realm must map its levels (`acr.loa.map`); without it `acr` is `1` and meets nothing.
- `pm-mfa` cannot be met until the realm has a second-factor flow: a later slice.
- Trace a refusal by request id: audit `auth.stepup.*`, log `Login callback failed` with `why`.

## Not in this slice

The credential-change events endpoint, stream
binding, and the web app swap. The device-revoke endpoints check only the age of
the last sign-in, not the ACR level.

## The principal of a business route

`services/session-principal-source.ts` answers `PolicyGuard`'s question "who is calling". The rules and
their reasons are in `docs/design/auth-session-slice-2.md` section 2.1. To debug a refusal, read the
`Authorization decision` and `SessionPrincipal` log lines of the request id: a 404 before any decision
means no usable seat, and a role that was left out is named in a warning.

## The picker routes

`account.controller.ts` serves `/auth/projects` and `/auth/organisation`, and
`services/session-project.service.ts` decides what they list, with the same factory as the guard. A
project missing from the picker therefore has the same causes as a 404 on its routes: no live seat
or membership, or a participation that is not active or suspended. A person in several companies sees
nothing until one is chosen.

## Company routes (RULINGS 15)

A route marked `@CompanyRoute()` acts for the company the session has chosen, with no project. It
must be listed in `COMPANY_ROUTES` (`api-routes.ts`); a fitness test holds the list.

- Rights come only from `organisation_member_roles`, judged by `decideCompany` against every party
  type of the company. A record of a project is never decided there.
- No company chosen: 409 `COMPANY_NOT_CHOSEN`, so the web can ask.
- `@CompanyRoute({ visibleTo })` names a reference list. The seats are then read too, only to
  answer a refusal with 403 (the caller reads the list) or 404. Permission stays `decideCompany`'s.
- `GET /auth/session` returns `companyPermissions` for showing screens. It authorises nothing.

### The host company

`principal.hostTenant` means that the company the request acts for owns this installation. The one
source is `organisations.tenant_owned` (at most one per tenant, one tenant per installation), read
with the membership or the seat on every request and never taken from the token or the client.
Anything but `true` is a guest. It is not `participants.is_host`, which marks per project that a
consultant hosts it. It is a flag, not a role: a company role still adds nothing on a project route.

## Reference reads

A route marked `@RequireReference` (reads only) names no project. Its principal carries the company
roles of the acting company, and `request.referenceSeats` one principal for each live seat of that
company, so a role counts with the party type of its own seat. This is safe because these lists hold
no project or company data: the only question is whether the person holds the permission anywhere.

## Routes over the caller's own data

A route marked `@RequireOwnData` names no project. Its principal carries the chosen company and no
role, so it permits only what membership itself grants; the guard checks membership on each request.

| Answer                        | Why                                      | Where to look                       |
| ----------------------------- | ---------------------------------------- | ----------------------------------- |
| 401 `SESSION_REVOKED`         | The user was removed                     | `services/removed-user-sessions.ts` |
| 403 "Choose a company first." | Member of several companies, none chosen | `POST /auth/organisation`           |
| 409 on "mark all read"        | The screen was made for another company  | reload the screen                   |
| 403 on a change               | Every seat of the company is suspended   | `participants.status`               |
