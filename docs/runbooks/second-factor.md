# The second factor

Signing a record that counts asks for a second factor: a six-digit code from an authenticator app
on the person's phone. The identity provider asks for it, not the app.

## For the client's administrator

The first time somebody signs such a record, they sign in again, scan a picture with an
authenticator app and keep the recovery codes shown to them. After that they type the code from the
app when asked. A code works once. Several wrong codes in a row lock the account for a short while.

A person who lost their phone uses a recovery code ("Try another way" on the code page). If they
have none, open **Setup → Companies → the person** and choose **Reset second factor**. You are asked
for your own second factor first. The person is signed out everywhere and sets it up again at their
next signature. The request and its end are in the audit log.

- Check who is asking, by a way you trust, before you reset: whoever signs in next with that
  person's password sets up the new factor.
- You cannot reset your own. Another administrator does it.
- A person who belongs to two companies, or holds a host role, is reset by the host's
  administrator.

## For the operator

### Setting up an installation

Import [`pm-realm.json`](../../infra/docker/keycloak/client/pm-realm.json) into Keycloak with the
theme folder `infra/docker/keycloak/themes/mubinflow`, and give Keycloak these variables for the
import:

| Variable | Value |
| --- | --- |
| `PM_PUBLIC_ORIGIN` | the address people open, without a trailing slash |
| `PM_BACKCHANNEL_LOGOUT_URL` | where the API takes logouts (the chart's README, "Back-channel logout") |
| `PM_OIDC_CLIENT_SECRET` | a long random value, the API's `OIDC_CLIENT_SECRET` |
| `PM_IDENTITY_ADMIN_SECRET` | another, the worker's `IDENTITY_ADMIN_CLIENT_SECRET` |

Then give the **worker** all four of `IDENTITY_ADMIN_URL`, `IDENTITY_ADMIN_ISSUER`,
`IDENTITY_ADMIN_CLIENT_ID` (`pm-identity-admin`) and `IDENTITY_ADMIN_CLIENT_SECRET`, and the **API**
`IDENTITY_ADMIN_CLIENT_ID` alone. With the chart: `identityAdmin.enabled`.

A reset ends the person's open sessions at once only if the identity provider can reach
`PM_BACKCHANNEL_LOGOUT_URL`. Where it cannot, an open session lasts until the app next renews its
token. Check this after installing: reset a test person who is signed in, and reload their page.

The reset client may manage the realm's users, which includes more than factors (their passwords,
for one). Keep its secret with the worker only, and change it if the worker's environment leaked.

A realm that already exists does not change by importing again. Copy the browser flow
`pm browser`, the required actions, the one-time password policy, the brute force settings and the
client `pm-identity-admin` from the file.

### When no administrator can

If the only administrator lost their factor and codes, remove their **OTP** and **recovery codes**
under the user's *Credentials* in the Keycloak admin console, and sign their sessions out. The app's
audit log does not see this: write down who asked, how you checked, and when. The realm records the
admin console's changes.

### What a failed reset says

See the [module's notes](../../apps/api/src/modules/tenancy/second-factor/README.md).

### Known limits

- The flow has no sign-in through another identity provider. A client who wants one needs the flow
  changed, and the same two levels kept.
- A person with no factor whose password-only session asks for `pm-mfa` without signing in again
  gets an error from Keycloak. The app always asks for a fresh sign-in, which works.
