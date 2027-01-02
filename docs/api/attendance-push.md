# Sending attendance from a terminal or gateway

This is the generic push contract (design `docs/design/06-site-attendance.md` sections 4 and 5.2).
A terminal, or a gateway in front of one, posts signed batches of arrivals and departures. A site
whose terminal cannot send uses the CSV import instead (section "Files" below).

## Before the first batch

Someone enrols the device in the product and a second person approves it. The enrolment shows the
device secret once. It is 32 random bytes written as base64url; the signing key is the **decoded
bytes**, not the text.

The key id is `pmd1.<tenantId>.<projectId>.<deviceId>`.

## The request

`POST /api/v1/attendance-ingest`, `Content-Type: application/json`, at most 256 KB.

| Header | Value |
| --- | --- |
| `X-Device-Key-Id` | the key id |
| `X-Device-Timestamp` | Unix seconds |
| `X-Device-Nonce` | 16 to 64 of `A-Z a-z 0-9 _ -`, new for every request |
| `X-Device-Signature` | base64url of HMAC-SHA256(key, signing string), without padding |

The signing string is five lines joined by a line feed, with none at the end:

```text
pm-attendance-ingest-v1
<keyId>
<timestamp>
<nonce>
<lower-case hex SHA-256 of the body>
```

The body is canonical JSON (RFC 8785): send exactly the bytes you hashed.

| Field | Meaning |
| --- | --- |
| `batchId` | a UUID of your own for this upload |
| `sentAtDeviceTime` | your clock at sending, UTC, `YYYY-MM-DDTHH:mm:ss[.sss]Z` |
| `events` | 1 to 500 events (an installation may set fewer; the default limit is 100) |
| `events[].deviceSeq` | your own counter, from 1, never reused for another event |
| `events[].workerRef` | the platform's worker handle or your own person id: 1 to 64 of `A-Z a-z 0-9 . _ : -`, never a name |
| `events[].deviceTime` | when it happened, UTC, same form |
| `events[].direction` | `in` or `out` |
| `events[].verificationMethod` | `device_verified`, `card`, `qr` or `manual` |
| `events[].listState` | managed devices only: `fresh` or `stale` |

No other property is accepted. Never send a template, an image or any biometric sample.

## The answer

`200` with `receivedAt` and one result per event: `accepted`, `duplicate`, or `rejected` with a
`code`. The flags `CLOCK_SKEW` and `TIME_AFTER_SEND` mark events that are stored but wait for a
person. Keep a batch until it is answered with `200`, then send it again if the answer was lost: a
repeat is a `duplicate`, never a second event.

| Status | Meaning | What to do |
| --- | --- | --- |
| 400 | the body does not match | fix the sender; do not retry unchanged |
| 401 | not authenticated | check the key id, the secret and the signing string |
| 403 | the device is not active, or revoked | stop and tell the site; a revoked device posts what it holds to `/api/v1/attendance-quarantine-ingest` |
| 413 | too large | send smaller batches |
| 429 | too many requests | wait for the seconds in `Retry-After` |

An offline device sends old batches later: nothing is refused for being old.

## Worked example

With the secret `BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc` (32 bytes of value 7, for testing only):

```text
body       {"batchId":"44444444-4444-4444-8444-444444444444","events":[{"deviceSeq":1,"deviceTime":"2026-03-02T03:00:00Z","direction":"in","verificationMethod":"card","workerRef":"B-1"}],"sentAtDeviceTime":"2026-03-02T03:00:05Z"}
key id     pmd1.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.33333333-3333-4333-8333-333333333333
timestamp  1772420405
nonce      AAAAAAAAAAAAAAAAAAAAAA
body hash  df7c8c54a2d73a355fbbda66d3f15ea84c3e63e6b0e4531a985a17cc68f9a715
signature  0QwOg_fFizSS5Uk8Z9g55jVQSAWKXtak-hVjtx0BSQ0
```

## Files

Someone of the device's company sets the column mapping of the device
(`PUT .../attendance/devices/{deviceId}/column-mapping`) and, where the terminal uses its own person
ids, the map to workers (`PUT .../worker-map`). The file is CSV (RFC 4180, UTF-8, at most 2 MB and
5,000 rows) with a header row. Each record number is taken once for a device, until the file that
held it is rejected. Record numbers are kept apart from `deviceSeq` of signed batches. The
time is `YYYY-MM-DD`, `DD/MM/YYYY` or `MM/DD/YYYY` as the mapping says, followed by `HH:mm` or
`HH:mm:ss`, in UAE time or UTC. The whole file is taken or refused; a refusal names the line. A
second person approves it, and only then do its rows count.
