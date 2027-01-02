# Runbook: a security incident

**Not yet exercised.** No client contract has set a notification time, and no contact is named.

## 1. Open the record

Write down the time in UTC, who reported it, what was seen, and the installation. Keep every step and its time in the same record. Do not put personal data or keys in it.

## 2. Contain

1. **A person's account:** in the identity provider, disable the account and sign out its sessions. The product ends its own session when the provider says so.
2. **A key or password:** change it where the installation keeps it, then restart what reads it. Keys of person data: rotate, never delete, or old rows cannot be read.
3. **A fault in the product:** switch the module off (`MODULES_DISABLED` or the client folder), or stop the service.

## 3. Find out what happened

1. Logs: search by `requestId`; the lines of one request carry the same one.
2. The audit log, after checking it is whole: [audit-chain-verification.md](audit-chain-verification.md).
3. Copy logs and the audit report somewhere they cannot be changed before anything is restarted or restored.

## 4. Tell the client

Tell the client's named contact what is known, what is not, what was done and when the next word comes. The time to do so is the contract's. Without one, tell them the same day. Counsel decides what the law asks (PDPL; for a Dubai entity also its reporting hub): see GOV-16 and GOV-23 on [government-compliance.md](../security/government-compliance.md).

## 5. Afterwards

Write what happened and why. Every fix starts with a test that fails first.
