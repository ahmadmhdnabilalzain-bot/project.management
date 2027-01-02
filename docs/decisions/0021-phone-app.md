# 0021. One phone app for all installations, signed in with bearer tokens

- **Status:** Proposed
- **Date:** 2027-01-02
- **Deciders:** leader session (draft by a worker)

## Context

Release 2 brings a phone app that works on site without a signal. Each client has its own installation
(L-059). ADR-0011 D8 left the sign-in of the app to a later decision: the API today refuses every
`Authorization` header. ADR-0004 chose Expo and left the offline engine to this release. The details
are in [the design](../design/phone-app.md).

## Decision

One Expo app, connected at run time to one installation by its address; sign-in with OpenID Connect and
PKCE in the system browser; our own small queue for unsent work, not a database sync engine.

- **Bearer path** as ADR-0011 D8: signature, issuer, expiry, algorithm list, audience `pm-api`,
  authorised party `pm-mobile`; the web's client is rejected. Identity, company, seat and roles are
  read from the database on every request, as for a session. Audit entries are to say `bearer` and the client; they do not yet.
- **Keycloak client `pm-mobile`:** public, code flow with PKCE S256, no direct grants, the
  private-use redirect `com.mubinflow.projects:/callback`.
- **Long sign-in:** `offline_access` for this client only, idle limit 7 days, absolute 30 days, so a
  week underground does not end the session. Access tokens stay short. ADR-0011 rejected offline
  tokens for the web, where nothing needs them; this does not change the web.
- **The token is bound to the address.** The app sends a token only to an address its audience names
  (a mapper on each installation's `pm-mobile` client), so a false installation that names a true
  sign-in server receives nothing.
- **Off by default.** The discovery route and the bearer client work only where the installation has
  turned phones on.
- **Offline:** read copies plus a queue of operations with ids chosen by the phone. The server decides;
  a stale edit is refused, never merged silently.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| One app build per client | Own name and icon in the store | A build and a store listing per client, and each update many times | One operator cannot keep that up; branding is read at run time |
| Universal links instead of a private redirect | Harder to hijack | Needs each client's domain registered in the app at build time | Impossible with one app; PKCE covers interception of the code |
| No `offline_access`, sign in when the session ends | Shorter exposure | Daily sign-in, and none possible without a signal | Unsent work would wait on a password |
| A sync engine (local database replicated to the server) | Edits merge by itself | A second access model beside row security; money and party walls would be rebuilt on the phone | Too large a risk for creates and a few edits |
| A web app installed on the home screen | No new code base | No keystore, storage can be evicted, weak background work | Principle 7 asks for native offline |

## Consequences

- **Positive:** one app to release; the server's rules apply unchanged; nothing new to run.
- **Negative:** a second way into the API to secure and test; a token on the phone that lives up to 30
  days; no sending while the app is closed.
- **Follow-ups:** the realm change and its check on the pinned Keycloak. Refresh rotation is a setting
  of the whole realm and is already on (`pm-dev-realm.json`), so it applies to the phone too: a lost
  refresh reply costs the sign-in, never unsent work. `offline_access` withheld explicitly from every
  other client; a test that ending a person's phone sessions ends the offline tokens; the threat
  model's row for the phone; push and store publishing as separate decisions.
- **Revisit when:** edits on the phone become common enough that conflicts are routine, or a client
  needs two installations in one app.
