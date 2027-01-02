# The sign-in realm: no offline token for Keycloak's own clients

Keycloak gives every realm the clients `admin-cli`, `account`, `account-console` and
`security-admin-console` (the admin console). Each may ask
for `offline_access`: a sign-in that lasts for weeks and that signing out does not end.
`admin-cli` gives one for an email address and a password alone. Only the product's own apps may
have such a sign-in.

The realm files of this repository are imported with those four closed. A realm that was made
any other way, or before this change, must be checked, and so must the `master` realm.

## Check, then close

Run it from a checkout, on a machine that reaches Keycloak over TLS. It needs Python 3 and
nothing else. It asks for the administrator's password, or reads `KEYCLOAK_ADMIN_PASSWORD`.

```sh
python3 scripts/keycloak_offline_access.py --url https://id.client.example --realm pm --realm master
```

| Exit status | Meaning |
| --- | --- |
| 0 | All four are closed in every realm named |
| 1 | At least one may ask for an offline token; each is listed |
| 2 | The check could not be made: conclude nothing |

To close them, run the same command with `--apply`. It removes the scope from the four clients
and nothing else, and checks again. Running it twice does no harm. A token that `admin-cli` was
given before can no longer be renewed.

## When

- After a realm is created, before anybody signs in.
- After an upgrade of Keycloak.
- After a client's own administrator changed the realm's clients or client scopes.

## What it does not cover

A client that somebody adds to the realm gets `offline_access` as an optional scope by itself.
Remove it there, in the admin console under the client's **Client scopes**.
