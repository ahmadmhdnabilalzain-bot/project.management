#!/usr/bin/env python3
"""Validate render.yaml against Render's Blueprint JSON Schema, offline.

    python3 infra/render/validate-blueprint.py [path/to/render.yaml] [path/to/schema.json]

The schema is vendored in infra/render/schema/render.yaml.json (source URL and fetch
date in infra/render/schema/SOURCE.txt), so no network is needed.

Needs `pip install pyyaml jsonschema`. Beyond the schema it checks what the schema cannot:

* every fromService points at a service of the stated type defined in the file;
* no environment variable holds a literal that looks like a credential;
* any variable whose name matches PASSWORD, SECRET, TOKEN, KEY or _URL is never a
  literal: it must be `sync: false`, `generateValue: true` or `fromService`;
* every variable has a value, `sync: false`, `generateValue` or `fromService`;
* no `dockerCommand` or `preDeployCommand` holds a quote character: Render reads none.

The checks live in `validate()` so tests can call them on in-memory blueprints.
"""

import json
import re
import sys
from pathlib import Path

import jsonschema
import yaml

DEFAULT_SCHEMA = Path(__file__).resolve().parent / "schema" / "render.yaml.json"

# Names that must never carry a literal value in the file.
SENSITIVE_NAME = re.compile(r"PASSWORD|SECRET|TOKEN|KEY|_URL", re.IGNORECASE)
# Literals that look like a credential whatever the variable is called.
SUSPICIOUS_VALUE = re.compile(r"(://[^\s/:@]+:[^\s/@]+@|AKIA[0-9A-Z]{16}|-----BEGIN)")
# Plain, non-secret literals are fine even under a sensitive-looking name when they
# are not a credential: these exact keys carry public identifiers, not secrets.
# (Every entry is a reviewed exception.)
ALLOWED_LITERAL_KEYS: frozenset = frozenset(
    # The name of a key provider, the id of a key pair and a variable that says how file
    # addresses are written: none of them is a key.
    {"CRYPTO_KEY_PROVIDER", "EVENTS_SIGNING_KEY_ID"}
)


def all_services(blueprint: dict) -> list:
    """Every service, wherever it is declared: at the top, or in a project's environment."""
    services = list(blueprint.get("services", []))
    for project in blueprint.get("projects", []):
        for environment in project.get("environments", []):
            services += environment.get("services", [])
    return services


def validate(blueprint: dict, schema: dict) -> list:
    """Return a list of problem strings; empty means valid."""
    problems = []
    validator = jsonschema.Draft202012Validator(schema)
    for error in sorted(
        validator.iter_errors(blueprint),
        key=lambda e: [str(p) for p in e.absolute_path],
    ):
        location = "/".join(str(part) for part in error.absolute_path) or "(root)"
        problems.append(f"schema: {location}: {error.message}")

    services = all_services(blueprint)
    names = {item["name"]: item["type"] for item in services if "name" in item}
    if len(names) != len(services):
        problems.append("duplicate service names")

    for service in services:
        # Render does not parse quotes: a quoted script arrives as one word and is "not found".
        for field in ("dockerCommand", "preDeployCommand"):
            if re.search(r"[\"'`]", str(service.get(field, ""))):
                problems.append(
                    f"{service.get('name')}.{field}: holds a quote character, which Render does "
                    "not read; write it without quotes (/bin/sh -c command args)"
                )
        for var in service.get("envVars", []):
            where = f"{service.get('name')}.{var.get('key')}"
            reference = var.get("fromService")
            has_literal = "value" in var
            managed = (
                var.get("sync") is False
                or bool(var.get("generateValue"))
                or reference is not None
            )
            if (
                reference is not None
                and names.get(reference["name"]) != reference["type"]
            ):
                problems.append(
                    f"{where}: fromService {reference['name']!r} "
                    f"is not a {reference['type']!r} in this file"
                )
            if has_literal and SUSPICIOUS_VALUE.search(str(var["value"])):
                problems.append(f"{where}: literal looks like a credential")
            if (
                has_literal
                and SENSITIVE_NAME.search(str(var.get("key", "")))
                and var.get("key") not in ALLOWED_LITERAL_KEYS
            ):
                problems.append(
                    f"{where}: name looks sensitive, so it must use sync: false, "
                    "generateValue or fromService, never a literal"
                )
            if not has_literal and not managed:
                problems.append(
                    f"{where}: no value, sync:false, generateValue or fromService"
                )
    return problems


def main(argv: list) -> int:
    blueprint_path = argv[1] if len(argv) > 1 else "render.yaml"
    schema_path = argv[2] if len(argv) > 2 else str(DEFAULT_SCHEMA)
    with open(blueprint_path, encoding="utf-8") as handle:
        blueprint = yaml.safe_load(handle)
    with open(schema_path, encoding="utf-8") as handle:
        schema = json.load(handle)

    problems = validate(blueprint, schema)
    if problems:
        print("INVALID")
        for problem in problems:
            print(f"  {problem}")
        return 1
    services = all_services(blueprint)
    print(
        f"OK: {blueprint_path} is valid "
        f"({len(services)} resources: {', '.join(sorted(s['name'] for s in services))})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
