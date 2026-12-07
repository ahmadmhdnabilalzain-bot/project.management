#!/usr/bin/env python3
"""Regenerates the audit-log golden vectors without any TypeScript code.

The vectors in src/platform/audit/audit-hash.test.ts must come from an
implementation independent of the one under test. This script is that
implementation: sorted keys, compact separators, UTF-8, hashlib only.

Run: python3 apps/api/test/support/gen_audit_golden.py
Prints before_hash, after_hash, the canonical event body and the event hash
for the golden event. Compare the output with the constants in the test.
"""

import hashlib
import json

GENESIS = "0" * 64


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_hex(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def main():
    before_hash = sha256_hex(canonical({"status": "draft"}))
    after_hash = sha256_hex(canonical({"status": "approved"}))
    body = {
        "id": "11111111-1111-4111-8111-111111111111",
        "tenant_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "seq": 1,
        "prev_hash": GENESIS,
        "occurred_at": "2026-12-07T09:30:00.000Z",
        "actor_type": "user",
        "actor_id": "22222222-2222-4222-8222-222222222222",
        "acting_for_id": None,
        "action": "document.approve",
        "record_type": "document",
        "record_id": "33333333-3333-4333-8333-333333333333",
        "ip": "203.0.113.7",
        "device_id": "dev_01",
        "app_version": "1.4.2",
        "before_hash": before_hash,
        "after_hash": after_hash,
    }
    text = canonical(body)
    print("before_hash:", before_hash)
    print("after_hash: ", after_hash)
    print("canonical:  ", text)
    print("hash:       ", sha256_hex(GENESIS + text))
    # The same event as the writer produces it since the client IP left the audit log
    # (ADR-0018 O6, T11): `ip` is always null, and the hash body keeps the key.
    body["ip"] = None
    text = canonical(body)
    print("canonical (ip null):", text)
    print("hash (ip null):     ", sha256_hex(GENESIS + text))


if __name__ == "__main__":
    main()
