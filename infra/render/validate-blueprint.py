#!/usr/bin/env python3
"""Validate render.yaml against Render's published Blueprint JSON Schema.

    python3 infra/render/validate-blueprint.py [path/to/render.yaml] [path/to/schema.json]

Fetch the schema first (it is data, not code):

    curl -sSfo /tmp/render.schema.json https://render.com/schema/render.yaml.json

Needs `pip install pyyaml jsonschema`. Beyond the schema it checks the cross-references
the schema cannot: every fromService points at a service defined in the file, and no
environment variable holds a literal that looks like a secret.
"""

import json
import re
import sys

import jsonschema
import yaml

blueprint_path = sys.argv[1] if len(sys.argv) > 1 else "render.yaml"
schema_path = sys.argv[2] if len(sys.argv) > 2 else "/tmp/render.schema.json"

with open(blueprint_path, encoding="utf-8") as handle:
    blueprint = yaml.safe_load(handle)
with open(schema_path, encoding="utf-8") as handle:
    schema = json.load(handle)

problems = []
validator = jsonschema.Draft202012Validator(schema)
for error in sorted(
    validator.iter_errors(blueprint), key=lambda e: list(e.absolute_path)
):
    location = "/".join(str(part) for part in error.absolute_path) or "(root)"
    problems.append(f"schema: {location}: {error.message}")

everything = list(blueprint.get("services", []))
names = {item["name"]: item["type"] for item in everything}
if len(names) != len(everything):
    problems.append("duplicate service names")

SUSPICIOUS = re.compile(
    r"(postgres(ql)?://[^\s:]+:[^\s@]+@|AKIA[0-9A-Z]{16}|-----BEGIN)"
)
for service in blueprint.get("services", []):
    for var in service.get("envVars", []):
        reference = var.get("fromService")
        if reference is not None and names.get(reference["name"]) != reference["type"]:
            problems.append(
                f"{service['name']}.{var['key']}: fromService {reference['name']!r} "
                f"is not a {reference['type']!r} in this file"
            )
        if isinstance(var.get("value"), str) and SUSPICIOUS.search(var["value"]):
            problems.append(
                f"{service['name']}.{var['key']}: literal looks like a secret"
            )
        if (
            "value" not in var
            and "fromService" not in var
            and not (var.get("sync") is False or var.get("generateValue"))
        ):
            problems.append(
                f"{service['name']}.{var['key']}: no value, sync:false or generateValue"
            )

if problems:
    print("INVALID")
    for problem in problems:
        print(f"  {problem}")
    sys.exit(1)
print(
    f"OK: {blueprint_path} is valid ({len(everything)} resources: {', '.join(sorted(names))})"
)
