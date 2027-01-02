#!/usr/bin/env python3
"""No offline token for Keycloak's own clients of a realm.

Keycloak gives every realm the clients `admin-cli`, `account`, `account-console` and
`security-admin-console`, each of which may ask for `offline_access`: a sign-in that lasts for weeks and outlives a sign-out. Only the
product's own apps may have one. The realm files of the repository are imported without it; this
script checks a realm that exists already, and closes it with `--apply`.

    python3 scripts/keycloak_offline_access.py --url https://id.client.example --realm pm
    python3 scripts/keycloak_offline_access.py --url https://id.client.example --realm pm --apply

The administrator's password is read from KEYCLOAK_ADMIN_PASSWORD, or asked for. Exit status:
0 closed, 1 open (without --apply), 2 the check could not be made. Standard library only.
"""

from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Sequence
from typing import Any

CLIENTS = ("admin-cli", "account", "account-console", "security-admin-console")
SCOPE = "offline_access"
LISTS = ("default-client-scopes", "optional-client-scopes")
LOOPBACK = {"localhost", "127.0.0.1", "::1"}
TIMEOUT_SECONDS = 30


class CheckFailed(Exception):
    """The realm could not be read or changed; nothing may be concluded from it."""


def require_safe_url(url: str) -> str:
    """The password of an administrator goes only over TLS, or to this machine."""
    parts = urllib.parse.urlsplit(url)
    local = parts.scheme == "http" and parts.hostname in LOOPBACK
    if not (parts.scheme == "https" or local):
        raise CheckFailed("--url must start with https:// (http only for this machine)")
    return url.rstrip("/")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the administrator's token to an address nobody checked."""

    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, *rest: Any) -> None:
        raise CheckFailed(f"{req.full_url} redirects; give --url the address itself")


def opener_for(url: str) -> urllib.request.OpenerDirector:
    """Plain http is only for this machine, so it must not leave it through a proxy."""
    handlers: list[urllib.request.BaseHandler] = [NoRedirect()]
    if urllib.parse.urlsplit(url).scheme == "http":
        handlers.append(urllib.request.ProxyHandler({}))
    return urllib.request.build_opener(*handlers)


class Admin:
    """The few calls of Keycloak's admin API that this script needs."""

    def __init__(self, url: str, user: str, password: str) -> None:
        self.url = url
        self.opener = opener_for(url)
        form = {"grant_type": "password", "client_id": "admin-cli"}
        form |= {"username": user, "password": password}
        answer = self._send(
            "POST",
            "/realms/master/protocol/openid-connect/token",
            urllib.parse.urlencode(form).encode(),
        )
        self.token: str = answer["access_token"]

    def _send(self, method: str, path: str, body: bytes | None = None) -> Any:
        request = urllib.request.Request(self.url + path, data=body, method=method)
        if hasattr(self, "token"):
            request.add_header("Authorization", f"Bearer {self.token}")
        try:
            with self.opener.open(request, timeout=TIMEOUT_SECONDS) as response:
                raw = response.read()
        except urllib.error.HTTPError as error:
            raise CheckFailed(f"{method} {path} answered {error.code}") from error
        except urllib.error.URLError as error:
            raise CheckFailed(f"{self.url} cannot be reached: {error.reason}") from error
        return json.loads(raw) if raw else None

    def get(self, path: str) -> Any:
        return self._send("GET", f"/admin/realms/{path}")

    def delete(self, path: str) -> None:
        self._send("DELETE", f"/admin/realms/{path}")


def open_doors(admin: Admin, realm: str) -> list[tuple[str, str, str]]:
    """(client, list, path) of every place where one of the three may ask for the scope."""
    found = []
    name = urllib.parse.quote(realm, safe="")
    for client in CLIENTS:
        matches = admin.get(f"{name}/clients?clientId={client}")
        if not matches:
            raise CheckFailed(f"realm {realm} has no client {client}")
        base = f"{name}/clients/{matches[0]['id']}"
        for scopes in LISTS:
            for scope in admin.get(f"{base}/{scopes}"):
                if scope["name"] == SCOPE:
                    found.append((client, scopes, f"{base}/{scopes}/{scope['id']}"))
    return found


def run(admin: Admin, realm: str, apply: bool) -> int:
    found = open_doors(admin, realm)
    for client, scopes, path in found:
        if apply:
            admin.delete(path)
            print(f"{realm}: {client}: {SCOPE} removed from its {scopes}")
        else:
            print(f"{realm}: {client}: {SCOPE} is in its {scopes}")
    if apply and open_doors(admin, realm):
        raise CheckFailed(f"realm {realm} still gives {SCOPE} after the change")
    if found and not apply:
        print("Run again with --apply to remove it.")
        return 1
    print(f"{realm}: closed for {', '.join(CLIENTS)}.")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--url", required=True, help="base address of Keycloak")
    parser.add_argument("--realm", required=True, action="append", help="may be repeated")
    parser.add_argument("--admin-user", default="admin")
    parser.add_argument("--apply", action="store_true", help="remove the scope")
    args = parser.parse_args(argv)
    try:
        url = require_safe_url(args.url)
        password = os.environ.get("KEYCLOAK_ADMIN_PASSWORD") or getpass.getpass(
            "Keycloak administrator password: "
        )
        admin = Admin(url, args.admin_user, password)
        results = [run(admin, realm, args.apply) for realm in args.realm]
    except CheckFailed as failure:
        print(f"keycloak_offline_access: {failure}", file=sys.stderr)
        return 2
    return max(results)


if __name__ == "__main__":
    sys.exit(main())
