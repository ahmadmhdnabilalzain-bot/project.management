# 0010. Site devices, kiosks and anonymous QR access

- **Status:** Accepted
- **Amended 2026-12-07 (owner rulings):** (1) Drawing QR: drawings open as they are, but only for the right roles with real-world authority. There is no anonymous drawing-status view, and an anonymous scan reveals nothing for every target (D2). (2) Hazard reporting: labourers do not report hazards from a kiosk. The foreman raises the observation for the crew (D3, Consequences). (3) Unit or occupant QR: pending owner decision (occupant defect reporting).
- **Amended 2026-12-07 (L-042):** the platform ends at handover. Target T4 (unit QR for defects) is withdrawn: no unit QR codes are issued, and no occupant or FM identity exists.
- **Date:** 2026-12-07
- **Deciders:** leader session. Drafted by a worker session; revised after leader review of PR #14.

## Context

Labourers are records, not users, and never log in (L-026, ADR-0005, spec 01 R-20). Everyone else on site is an authenticated user. Yet several workflows must work for people or machines that are not logged-in users: a labourer signing a toolbox talk, a biometric terminal posting a punch, a visitor scanning a QR code on a printed drawing, an authority opening an external transmittal link. Each of specs 01, 02, 04 and 06 assumes a piece of this, and no document owns the whole. Spec 04 §13.2 item 3 asks who owns it, and spec 02 §13.2 item 2 asks the leader to confirm the anonymous-access position.

Already decided by the leader and not reopened here: spec 06 owns the attendance-device registry entity (`AttendanceDevice`), and spec 01 owns the device ingest API (authentication, idempotency, rate limits).

Why this needs an ADR: these touchpoints are the only entry points to the platform that bypass Keycloak login and the policy service's user checks. A mistake here is a data leak or forged attendance that feeds payroll (WPS), so the design must be fixed before Phase 3 builds the ingest API and the QR resolver.

### Threats this design addresses

STRIDE-style, kept short. The detailed model lives in `docs/security/threat-model.md` (written in parallel, not depended on here).

| ID | Threat | Touchpoint | Addressed by |
| --- | --- | --- | --- |
| TH-1 | A QR token is guessed or enumerated and reveals project data | QR | 128-bit random tokens, uniform responses, rate limits, nothing revealed to anonymous scans (D2) |
| TH-2 | A scan on one tenant's host or token leaks another tenant's data | QR, device | Tenant derived from the token or device record, never from the request (D1, D2) |
| TH-3 | A stolen, cloned or rogue device injects attendance and inflates wages | Device | Per-device keys, event-level signatures, two-person activation, revocation (D1) |
| TH-4 | Replay of captured device traffic | Device | Signed timestamp, idempotency key, nonce cache (D1) |
| TH-5 | Buddy punching or a photographed gate card used by someone else | Kiosk, gate | Assurance levels, attended mode, velocity checks (D3) |
| TH-6 | Worker personal data shown to bystanders or read off a lost device | Kiosk, gate | Display minimisation, encrypted device cache, remote revoke (D3, D4) |
| TH-7 | Stale offline data silently treated as valid | Gate | Staleness rules aligned with spec 06 R-5 (D4) |
| TH-8 | Anonymous endpoints used for denial of service or audit-log flooding | QR, device | Edge pre-validation, layered rate limits, separate access log (D2, D5) |
| TH-9 | A lost or revoked device is not noticed | Device | Heartbeat alerts, 60-second revocation, late-event quarantine (D1) |
| TH-10 | No trace of who or what did something | All | One audit vocabulary with stable reason codes (D5) |

## Decision

### Inventory of unauthenticated and device-authenticated touchpoints

**How this was searched.** Case-insensitive `grep -n -E "kiosk|QR|anonymous|unauthenticated|device|biometric|gate|turnstile|offline|no login|without (a )?login|tablet|scan"` over specs 01, 02, 04 and 06, plus `team list|sign.on|acknowledg|sign off|worker.*sign|permit holder` over spec 04 and `R3|R2|R1` combined with `attendance|device|gate|worker` over spec 06. Hits were read in context and de-duplicated. Specs 03, 05 and 07 contain no touchpoints of this kind and were not searched; the reconciliation pass should confirm that.

"Anonymous" means no user session and no device credential. "Device" means a registered device authenticating with its own credential. "Attended" means a logged-in staff member operates the screen.

| ID | Touchpoint | Where specified | Actor | Data read | Data written | Offline? |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | Printed-drawing QR currency check | 02 §6.4 R-34, R-35, R-20, §12.2 AC-17, AC-18; 01 §8.9, R-24, AC-23 | Signed-in site user with a role and project access. An anonymous scan gets a sign-in prompt only (owner ruling) | Anonymous: nothing. Signed in, if the policy service allows: drawing number, revision, status (Current, Superseded by X, Withdrawn, Archived), successor revision and date | Access-log entry | No. R1 is online-only. Never served from a cache |
| T2 | Generic QR resolver for rooms, assets, material batches, plant, POs, worker gate cards (units withdrawn, L-042) | 01 §8.9, R-24; 04 §4.1 `asset.qr`, §8.1 inspection journey (QR at location); 06 §4.3 `PlantAsset.qr_code`, §8.1 receive, issue and certify journeys, §8.2 | Anonymous gets a sign-in prompt. A signed-in user gets the target if permitted | Anonymous: nothing. Signed in: the target, per the policy service | Via the normal forms, never via the scan | No in R1. Signed-in offline use arrives with native apps (01 §8.10) |
| T3 | Site QR to report an incident | 04 §5.6 (state diagram, report row), §8.1 incident journey | Any user. Spec 04 §8.1 says "anyone", §5.6 says "any user" (conflict, see D2) | Nothing before sign-in | Draft incident after sign-in | No in R1 |
| T4 | Withdrawn (L-042): unit QR for defects (DLP helpdesk) | 04 §5.9, §8.1 handover journey | Withdrawn (L-042). No unit QR codes are issued and no occupant or FM identity exists | Withdrawn | Withdrawn | Withdrawn |
| T5 | Secure external transmittal link | 02 §5.5 (U-08), R-36, `external_link` in §4.1; 01 §3.6 | Occasional recipient (authority, supplier, neighbour consultant), holding a bearer link | Files in that transmittal only, within the sensitivity cap | First-open, download and acknowledgement receipts | No |
| T6 | Labourer toolbox-talk (TBT) attendance at a kiosk, QR or biometric touchpoint | 04 §2.1 (BP-7.3.1), §6.4 R-32, §8.1 TBT journey, §10, §12.4 AC-20, §13.2 item 3; 01 §3.1 | Labourer, through a registered device | Pass verdict and minimal display fields (D3) | `AttendanceEvent`-class record against the worker, with device id | Yes (D4) |
| T7 | Labourer induction attendance and result at a kiosk | 04 §3 (intro), §4.1 `induction`, R-33; §10 | Labourer, through a registered device | Same as T6 | Induction attendance on the worker record. The induction result stays an authenticated staff action | Yes |
| T8 | Gate attendance: biometric, face and turnstile devices | 06 §2 (BP-8.2.1), §4.1 `AttendanceDevice` and `AttendanceEvent`, §6.1 R-5 and R-10, §10, §12.2 AC-12, §12.3 AC-40, AC-41; 01 §2 (BP-17.3.3), §10 hardware row | Device (vendor terminal or edge gateway) | Cached authorisation list. Worker reference and verdict | `AttendanceEvent`, device heartbeat | Yes. Staleness per R-5 |
| T9 | Gate scan of the worker gate-card QR | 06 §4.1, §8.1 onboard journey (issue induction and gate QR), §8.2 (worker gate card QR); R-5 | Security user on a gate console, or an unattended scanner | Pass or fail with the specific reason | `AttendanceEvent` with `source` set to the gate or kiosk device | Yes (offline gate buffer, 06 §8.1) |
| T10 | Vehicle and visitor pass scan at gate | 06 §4.3 `GatePass`, §5.11, §8.1 "Book a slot", §12.1 AC-4 | Security user (attended handheld or console) | Pass validity, slot, plate | Check-in and check-out timestamps | Yes ("offline gate list", 06 §8.1) |
| T11 | Emirates ID reader at the gate | 06 §10 (reader row), §7.1, R-45 | Peripheral attached to an attended gate console | Name and ID number, for a visitor pass only | Encrypted pass fields (R-45) | Yes, through the console |
| T12 | Hardware QR scanners, weighbridges, GPS trackers | 01 §2 (BP-17.3.3, R3), §10 hardware row; 06 §10 telematics (R4) | Device | Nothing, or QR text | Scanner events, weighbridge tickets, positions | Device-dependent |

Anonymous or device writes exist only in T5 (receipts), T6 to T9 and T12. T1 to T4 never write business data, and an anonymous scan of any of them gets a sign-in prompt only. Everything that a person does with a QR code after signing in goes through the normal policy service and is not an anonymous touchpoint.

### D1. Device identity and enrolment

**Decision.** Every device that calls the ingest API has its own identity, bound to one tenant, one project and one location. Credentials are per-device, hardware-attested keys with request and event signing for managed devices, and a per-device HMAC secret (envelope-encrypted, not hashed) in a restricted profile for vendor terminals that cannot sign. Static shared tenant keys and mutual TLS are not used.

- **Who enrols.** A user with `attendance_device:manage` (spec 06 §3.1: contractor HR, security supervisor) creates the registry entry in spec 06 (`status = pending`). The platform shows a one-time enrolment code, valid 15 minutes (product default, tenant-configurable). The person at the device enters or scans it.
- **Two-person activation.** A different user holding the new permission `attendance_device:approve` must approve before the device becomes `active`. The enroller can never approve. `attendance_device` moves from R3 to R2 in the catalogue (D6). Rationale: a rogue device is a path to forged attendance, and attendance feeds payroll; this mirrors spec 06 R-6 and R-30. Tenants cannot disable this for devices of kind turnstile, biometric, face or kiosk.
- **Managed devices (our kiosk app, handhelds, edge gateways).** At enrolment the device generates an ECDSA P-256 key pair inside the platform keystore (Android Keystore or iOS Secure Enclave, or a TPM on a gateway), non-exportable. The platform stores only the public key. **Key attestation is required at enrolment**: Android Key Attestation or Apple App Attest. A device without a hardware-backed keystore is not eligible for the managed tier and uses the gateway tier. Each ingest request is signed per the signature profile below, and each queued attendance event is also signed individually at capture time. There are no bearer tokens to steal in transit. Offline-captured events stay verifiable when uploaded hours later.
- **Vendor terminals that only support static push credentials.** Preferred: an on-site edge gateway (a managed device above) polls the terminals over the LAN and forwards signed events through the `AttendanceIngest` port. Fallback: a per-device HMAC-SHA256 secret, shown once at enrolment. A hash cannot verify an HMAC, so the secret is **envelope-encrypted under the environment's KMS key** (ADR-0009 KMS keys, a key separate from the field-encryption key). The verifier decrypts it and holds it in memory for at most 5 minutes. The MAC input covers device id, per-device `seq`, timestamp and nonce, so replay is bounded as in the managed tier (see the signature profile). Optional source-IP allow-list, tighter rate limit. Events from this profile carry `assurance = vendor_asserted` (D3). This is a conscious weaker tier, accepted because many terminals cannot do better.
- **Binding.** The registry row (spec 06) holds `tenant_id`, `project_id` and `location_id`. After verifying the signature, the server sets `app.tenant_id` from the device record, never from the request body, and the device may write only for its own project. A worker reference must resolve to a worker deployed on that project, otherwise the event is stored `unverified` with reason `WORKER_NOT_DEPLOYED`. Relocating a device means revoke and re-enrol.
- **Rotation.** Managed device keys rotate every 12 months (product default) or on demand. The device signs a rotation request with the old key and the new public key; both are accepted for 7 days. HMAC secrets rotate with a 24-hour dual-valid window. Expiry warnings go to the registry owner 30 days ahead.
- **Revocation.** Revoke takes effect on the server within 60 seconds (same bar as spec 01 R-21 and AC-47). The verifier reads the device record on every request, or caches it with a TTL of at most 30 seconds. A revoked key may use **only a quarantine-only ingest path**. Everything it sends there is stored `unverified` with reason `LATE_FROM_REVOKED_DEVICE` and goes to the review queue (D4). `device_ts` is untrusted for revoked or stolen devices. Every other endpoint returns `DEVICE_REVOKED`. No silent loss. **Residual window:** an offline kiosk learns of revocation only at its next sync, so until then it keeps operating locally; its events are quarantined on upload.
- **Loss or theft.** "Report lost" revokes at once and, where the device is managed, queues a wipe command that the device executes on its next contact. Keys are non-exportable and the offline cache is encrypted with a keystore key (D4), so a lost device exposes little. Residual risk is noted in Consequences. **Lost gate cards:** online, a revoked card stops working at once. Offline gates keep accepting it until their cached list refreshes, up to `gate.auth_list_max_age_minutes` (default 240). A rotating, phone-shown QR for safety-critical musters is a future option, not part of this decision.
- **Liveness.** Every device heartbeats. No contact for longer than a tenant-configurable threshold (default 15 minutes during site hours, product default) raises `device.heartbeat_missed` to the registry owner.
- **Scope of the credential scheme.** Spec 01 owns the credential record (`device_credential`: public key, or the KMS-envelope-encrypted HMAC secret, plus state and rotation times) and the ingest API. It references the registry row in spec 06 by `device_id`. Non-attendance devices (weighbridge, GPS; R3 and R4) enrol through the same protocol and get their own registry in their own module.
- **Peripherals are not devices.** An Emirates ID reader, keyboard-wedge barcode scanner or similar attaches to an attended, authenticated console or an enrolled kiosk and has no credential of its own (T11, T12).

**Signature profile (managed tier).**

- **Request signing** follows HTTP Message Signatures (RFC 9421). Covered components: `@method`, `@target-uri` (or `@authority` plus `@path`) and `content-digest` per RFC 9530 (sha-256). Parameters: `created` within ±5 minutes (matching spec 01 OFF-9), `nonce`, `keyid` and `alg=ecdsa-p256-sha256`, and a fixed application `tag`. The server rejects any request missing a covered component, and keeps each nonce for at least twice the `created` window (10 minutes).
- Android Keystore and Secure Enclave return ECDSA signatures in DER form. RFC 9421's `ecdsa-p256-sha256` needs the raw `r||s` form (64 bytes), so the client converts DER to `r||s` before encoding, and the verifier rejects DER input.
- **Event signing is not RFC 9421.** Each attendance event carries a signature over a canonical payload of: device id, per-device monotonic `seq`, worker handle, direction, `device_ts`, idempotency key and `assurance`. The server detects `seq` gaps or reuse per device and flags the batch (`SEQ_GAP`) as a possible tampered queue (threat model T-23).
- **HMAC tier.** The MAC covers device id, `seq`, timestamp and nonce under the same windows.

### D2. What an anonymous QR scan may reveal

**Decision.** An anonymous scan reveals nothing, for every target kind, including printed drawings. It gets a sign-in prompt only. This follows the owner's ruling of 2026-12-07: "drawings will open as they are but for the right roles who have the authority in real life scenarios." A signed-in user sees what the policy service (role plus project access) allows. For a printed drawing that is the revision and its currency status, and the file only with the normal drawing permissions. Rule for all targets: **an authenticated response is a superset of the anonymous response, never the reverse.**

| Target kind | Anonymous scan shows | Signed-in scan |
| --- | --- | --- |
| Printed drawing (T1) | A sign-in prompt only. Not even the drawing number | Drawing number, revision, status (Current, Superseded by X with the date, Withdrawn, Archived), only if role and project access allow. Plus a link to the current revision if permitted (spec 02 R-35). An old print keeps resolving, so it still shows "superseded" to a permitted user |
| Room, area, asset, plant, material batch, PO, site incident QR, worker gate card (T2 to T4, T9; the unit QR of T4 is withdrawn by L-042) | A sign-in prompt only. Not even the target's name | The target if the policy service allows, otherwise "no access" |
| Revoked, expired, unknown or malformed token | One uniform "this code is not valid" page, identical status code, body and timing | Same |

Withdrawn and Archived are drawing statuses, not token states. A revoked token (for example a compromised label) is a separate, uniform failure.

**Payload design.**

- URL form: `https://<resolver-host>/q/<token>`. The token is 16 bytes from a CSPRNG followed by an 8-byte truncated HMAC-SHA256 tag, a 1-byte key id and a 1-byte class marker, base64url-encoded (about 34 characters). Nothing in it is meaningful: no tenant id, project id, sequence, drawing number or worker identifier.
- The tag lets the resolver reject malformed or random tokens without touching the database. Skipping the database for a bad tag is acceptable because the tag key is secret, so a bad tag leaks nothing. The tag is compared in constant time (`timingSafeEqual`). **Authorisation never rests on the tag.** The token is looked up server-side, which is what makes revocation work. The tag key rotates by key id.
- **Token classes.** The class marker selects the tag key and the endpoints that accept the token. Two classes: **drawing and general targets** (T1 to T4), and **gate cards** (T9). A tag from one class never verifies under the other's key, so a drawing token can never be accepted at a kiosk, and a gate card never resolves as a drawing. This settles threat model A-2.
- Tokens are non-enumerable (128 bits of entropy), revocable, and reissued rather than edited. Printed labels show human-readable text (drawing number, asset tag) beside the code, but that text is a label, not a lookup key. There is no short manual-entry code, because it would be enumerable. Print QR with error correction level Q for dirty site conditions.
- A QR token is printed on paper and anyone can photograph it, so its power is limited to the minimal view above. It is still **stored only as SHA-256(token) with a unique index and looked up by hash**, for every class, matching threat model T-22(1) and ST-11. A database leak therefore yields no usable tokens. External-link tokens (T5) and API keys are stored the same way. HMAC device secrets are the exception, because they must be decryptable (D1).
- **Reprint and reissue.** Re-printing a drawing label issues a **new token for the same target**; old prints keep resolving, so they can still show "superseded". Re-printing a gate card is a re-issue: the new token is active and the old one is revoked at once.
- Worker gate-card QR tokens are opaque like any other. They never encode an Emirates ID, passport number or worker id. Offline kiosks cache token hashes mapped to worker handles, never raw tokens.

**Tenant scoping.** The resolver has no tenant context. It uses a dedicated database role with `SELECT` on one narrow view (`qr_public_status`: token hash, token class, tenant id, target kind, minimal projection with no business data) and no access to any other table. After lookup it sets `app.tenant_id` from the token record, then evaluates the user (if any) through the normal policy service. The host or subdomain is never trusted for tenant selection. A single platform-owned resolver host (UAE-hosted, ADR-0005) is used in R1 so printed labels never depend on a tenant's DNS. Cross-tenant tests: tenant A's token scanned with tenant B's session reveals nothing beyond the sign-in prompt.

**Rate limiting.** ADR-0009 has no CDN and makes a WAF optional, so the tag pre-filter and the rate limits run in the in-region resolver with an application-level limiter. All values are product defaults and configurable: per source IP 60 scans per minute, per source subnet (/24 IPv4, /48 IPv6) 300 per minute, per token 120 per minute, invalid-token responses 10 per minute per IP with exponential back-off, plus a global ceiling. A whole site may share one NAT egress IP, so the per-IP limit is tuned per tenant or enrolled site egress addresses are exempted from it. The source IP comes from the trusted-proxy hop count (`TRUST_PROXY_HOPS`), never from a client-supplied header. Tripping a limit returns `429` with `Retry-After` and logs `qr.scan_anomaly`. **Uniform responses:** the resolver enforces a minimum response latency, so unknown, revoked and bad-tag tokens are indistinguishable by timing. Responses carry `Cache-Control: no-store` and a `checked_at` time, so a cached "Current" is never presented as fresh (T1 is a safety check on construction drawings, shown to signed-in users only).

**Audit.** Every scan is logged (spec 02 R-34, 01 R-24). See D5.

**Conflicts this resolves.**

- Spec 04 §8.1 says "anyone scans the site QR and reports", §5.6 says "any user". Decision: the site QR leads to sign-in. No anonymous incident write exists in R1. A labourer who witnesses an incident or a hazard tells the foreman, who raises the observation or incident for the crew (owner ruling: every group of labourers has a foreman). No kiosk or QR touchpoint lets a labourer report a hazard.
- Withdrawn (L-042): occupant defect logging by unit QR (T4). The platform ends at handover, so no unit QR codes are issued and no occupant or FM identity exists.

### D3. Kiosk interactions for labourers

**Decision.** A kiosk is a shared tablet in locked kiosk mode, enrolled under D1 (kind `kiosk`), tied to a location. No login exists. The worker identifies by presenting their gate-card QR to the kiosk camera or by biometric where the device supports it.

| Allowed at a kiosk | Not allowed at a kiosk |
| --- | --- |
| Clock in or out (T9) | Looking up a worker by typing a name, number or code (enumeration risk) |
| Sign attendance for an **open** TBT or induction session at this kiosk's project and location (T6, T7) | Viewing any other worker, any list or any project data |
| See own pass verdict, with the reason (R-5) | Editing any record, uploading files, exporting |
| Acknowledge content (TBT, induction) in the worker's language | Raising incidents, hazards or defects (the foreman does this for the crew) |

**PII shown.** Following spec 04 §3.5 (masked form: name, trade, employer, validity, no ID numbers): short display name, photo (attended mode only, see below), trade, employer, and a pass verdict. On failure, the specific reason from spec 06 R-5 as a document **type** ("visa expired", "induction missing"), never a number, date or document image. The screen clears after 5 seconds (product default). Never shown: Emirates ID, passport, visa or labour-card numbers, date of birth, wages, bank details, phone.

**Assurance levels.** Each event records how strongly the worker was identified, so downstream review knows what to trust:

| `assurance` | Meaning |
| --- | --- |
| `device_verified` | Biometric or face match performed on the device (vendor-defined confidence kept) |
| `attended_qr` | QR card scanned while a staff member sees the worker's photo and name on the console |
| `unattended_qr` | QR card scanned at an unattended kiosk. Possession-only, lowest assurance |
| `vendor_asserted` | Event from the restricted HMAC profile (D1) |
| `presenter_asserted` | Presenter recorded attendance by worker-record reference (spec 04 R-32, second path). This is a normal authenticated user action, not a device event |

**Anti-spoofing expectations.**

- The 60-second same-direction debounce (spec 06 R-10) and a per-worker velocity check (the same worker in at two sites, or in twice without an out, within a tenant-configurable window) both flag the event for timekeeper review rather than reject it.
- A TBT signature is accepted only while the session is open, only from a kiosk whose location matches the session, and only for a worker deployed on that project.
- Device time and server receipt time are both stored. Skew over 5 minutes is flagged (spec 01 OFF-9).
- `unattended_qr` events are accepted for attendance but are never enough on their own for safety-critical roll calls (permit team lists, muster). Those read `device_verified` or `attended_qr` only. This is the honest limit of a QR card: it proves possession, not identity.
- `source = manual` attendance events (a foreman or timekeeper entering attendance for a worker) need a supervisor co-sign before they count (threat model T-23(5)).
- `device_verified` events carry only a verdict and confidence, never templates or images. Cached kiosk thumbnails are personal data held on the device, covered by the cache controls in D4.
- No photo or biometric capture at the kiosk by default, consistent with spec 06 §7.1 data minimisation. Enabling capture is a tenant opt-in under PDPL and is UNVERIFIED (spec 06 Q-L7).

**Clarification of "QR touchpoint".** Spec 04 R-32 allows attendance from a "registered kiosk, QR or biometric touchpoint". This ADR defines a QR touchpoint as a **registered scanner device reading the worker's card**. A worker scanning a session QR with an unregistered personal phone is not accepted, because there is nothing to identify the worker. Spec 04 should say so.

### D4. Offline behaviour and staleness (aligned with spec 06 R-5)

**Decision.** Device touchpoints work offline by buffering signed events. Web touchpoints (T1 to T5) do not work offline and are never served from a cache.

- **Authorisation list.** A device holds an encrypted cached list, issued by the server with `list_issued_at` (server time). Per worker it holds an opaque handle, the verdict with reason code, a short display name and, for attended profiles only, a photo thumbnail. It holds no ID numbers or wages. The encryption key lives in the keystore. **The authorisation-list download is the single scoped read a device credential has** (threat model ST-12). It is bound to the device's project and returns handles, display names and optional thumbnails, with no ID numbers and nothing else.
- **Staleness.** Age is measured as the monotonic time elapsed since the list was received, not by the device's wall clock. After a reboot with no sync the age is unknown and counts as stale. When age exceeds the tenant setting `gate.auth_list_max_age_minutes` (product default 240, not a legal value; spec 06 R-5), the device shows the staleness warning and stores every scan with `verification = unverified`, reason `LIST_STALE`. Stale scans are never silently treated as authorised.
- **Sync.** On reconnect the server evaluates each unverified event against the worker's authorisation state **as of the event time** and attaches a `verification_hint` (`would_pass` or `would_fail:<reason>`). The event **stays unverified** until a reviewer confirms or rejects it in the review queue. Auto-promotion is not allowed, because spec 06 R-5 forbids silent treatment as authorised.
- **Quarantine workflow.** Deciding needs the new permission `attendance_review:decide`. Decisions on `LATE_FROM_REVOKED_DEVICE` events need a security supervisor who is not the device's enroller. Outcomes are confirm or reject, each with a reason, each audited; bulk action is allowed for hint-matching `LIST_STALE` events. Items age on a 3-working-day SLA, then escalate. **Unverified events never feed timesheets or payroll (WPS) until confirmed.**
- **Buffer limits.** Each device has a configurable event cap (default 10,000, product default). When full the device refuses new scans with a visible message. It never drops silently.
- **Whether a stale gate admits or denies** is a site physical-safety policy outside this ADR. The spec 06 R-5 behaviour (warn and flag) is the default and is not changed here.
- **QR currency check (T1).** Online only in R1. A logged-in user's cached drawing PDF keeps its "may be outdated" banner (spec 02 §8.2). The status response is `no-store`.
- **Order and idempotency.** Events are applied in capture order per device and are idempotent on the key in spec 06 R-10, so retried batches never double-count.

### D5. Audit events for every touchpoint

**Decision.** One vocabulary, two sinks:

- **`audit_event`** (immutable, spec 01 R-12) for security-relevant and state-changing events: enrolment, activation, rotation, revocation, TBT or induction attendance posted, review-queue decisions, anomalies, token issue and revoke.
- **`access_log`** (append-only, partitioned by day, tenant-configurable retention) for high-volume reads: anonymous QR scans and external-link accesses. Keeping these out of `audit_event` stops anonymous traffic from flooding the audit trail. Spikes and anomalies are raised into `audit_event` as `qr.scan_anomaly`.

Common fields on every event: `event`, `request_id`, `tenant_id` (if resolved), `project_id`, `actor_kind` (`user`, `device`, `anonymous`, `worker_via_device`), `device_id`, `worker_ref` (opaque id, never a name), `outcome`, `reason_code`, `server_ts`, `device_ts`, `app_version`. Anonymous events store a truncated IP (/24 for IPv4, /48 for IPv6) and a user-agent class. Retention and lawful basis for IP data are UNVERIFIED (spec 06 Q-L7). External-link audit keeps the full IP and user agent as spec 02 §5.5 already requires. Per `docs/ENGINEERING_STANDARDS.md` §5, logs never contain tokens, secrets or names.

| Event | Touchpoint | Sink | Notes |
| --- | --- | --- | --- |
| `qr.token_issued`, `qr.token_revoked` | T1 to T4, T9 | audit | Actor, target kind, target id, reason on revoke |
| `qr.scan` | T1 to T4, T9 | access_log | Token reference (not the token), target kind, `outcome` of `anonymous_prompt`, `signed_in_redirect`, `invalid`, `revoked` or `rate_limited` |
| `qr.scan_anomaly` | T1 to T4, T9 | audit | Rate-limit trips, bursts of invalid tokens, a token scanned from many networks |
| `external_link.opened`, `.downloaded`, `.acknowledged`, `.revoked`, `.expired_access` | T5 | access_log, audit for revoke and acknowledge | Fields as spec 02 §5.5 |
| `device.enrol_requested`, `.enrol_approved`, `.activated`, `.key_rotated`, `.secret_rotated`, `.relocated`, `.revoked`, `.lost_reported`, `.wipe_acked` | T6 to T9, T12 | audit | Requester and approver both recorded |
| `device.auth_failed` | T6 to T9, T12 | audit (sampled when over rate) | Reason `DEVICE_UNKNOWN`, `SIGNATURE_INVALID`, `REPLAY_DETECTED`, `CLOCK_SKEW`, `DEVICE_REVOKED`. The response to the caller is a generic 401 plus a request id |
| `device.heartbeat_missed`, `.heartbeat_recovered` | T6 to T9 | audit | Registry owner notified |
| `attendance.event_accepted` | T8, T9 | the `AttendanceEvent` record (spec 06: audit yes) | Includes `assurance`, `source`, `verification` |
| `attendance.event_unverified` | T8, T9 | audit | Reason `LIST_STALE`, `LATE_FROM_REVOKED_DEVICE`, `WORKER_NOT_DEPLOYED`, `LOW_ASSURANCE`, `VELOCITY_FLAG`, `CLOCK_SKEW` |
| `attendance.event_rejected` | T8, T9 | audit | Reason `DEVICE_REVOKED`, `RATE_LIMITED`, `DUPLICATE` |
| `attendance.review_decided` | T8, T9 | audit | Reviewer, decision, bulk id, hint at decision time |
| `kiosk.tbt_signed`, `kiosk.induction_signed` | T6, T7 | audit | Session id, worker ref, device id, assurance |
| `kiosk.pass_checked` | T9 | access_log | Worker ref, verdict, reason code |
| `kiosk.lookup_denied` | T6 to T9 | audit | Attempt to use any action outside the allowed list |
| `gatepass.checked_in`, `.checked_out` | T10 | the `GatePass` record | Scanning user, device |

### D6. Release alignment (leader ruling)

**Decision.** Accepted by the leader on 2026-12-07.

- **R1:** the presenter records toolbox-talk (TBT) attendance by worker-record reference (spec 04 R-32, second path). No labourer touchpoint device is enrolled in R1.
- **R2, with the worker slice (spec 06 Q-T1):** kiosk clock-in and clock-out, kiosk TBT sign-on, the device registry, enrolment and the ingest API.
- **R3:** biometric, face and turnstile adapters, and the other hardware (weighbridge, GPS).
- **Unchanged in R1:** the anonymous QR resolver (T1) and signed-in QR use (T2 to T4), which need no device.

D1, D3 and D4 describe the target design and apply from the release in which each device class ships.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Mutual TLS with per-device certificates | Strong, standard, no application-level signing | Needs a private CA and certificate lifecycle on cheap tablets, awkward behind a CDN or load balancer, most vendor terminals cannot present a client cert, no protection for events buffered offline | Managed devices get stronger per-event signatures. Vendor terminals use a gateway or the HMAC tier |
| Static per-tenant API key shared by all devices | Simplest | One leaked key forges attendance for the whole tenant, no per-device revocation, no binding to a site | Fails TH-3 |
| Short-lived bearer device tokens from Keycloak | Reuses the identity provider | Thousands of devices as Keycloak clients, tokens in transit, still no offline event proof | Devices are not users, and per-event signatures are needed anyway |
| Device tokens minted by the platform (OAuth client-assertion style) | Familiar, sender-constrained variants exist | Extra token service to run, tokens still expire while offline | Request and event signing gives the same binding with fewer moving parts |
| Per-device signed requests plus event signatures (chosen) | Per-device identity, nothing to steal in transit, offline events verifiable later, simple revocation | Needs hardware-keystore support and a small signing library on each client | Chosen for managed devices |
| QR payload carries signed data (JWT-style) so it verifies offline | No database lookup | Cannot be revoked, leaks content in the payload, larger codes | Revocation and zero content matter more. A short tag is kept only as an edge pre-filter |
| QR payload is sequential or a short code | Easy to type and print | Enumerable, leaks volume | Fails TH-1 |
| Anonymous scan shows drawing status, or project, title and metadata, for convenience | Better for people without a login | Leaks commercially and security-sensitive information to anyone who photographs a drawing | Owner ruling 2026-12-07: nothing is shown without sign-in and the right role |
| Allow labourers to self-attend from a personal phone by scanning a session QR | No kiosk hardware | Nothing proves who the worker is, trivially shared | Rejected in D3 |
| Auto-promote stale-list scans to verified when the server re-check passes | Fewer review items | Silent treatment as authorised, contradicts spec 06 R-5 | Human confirmation stays, with a pre-filled hint |
| Put all anonymous scans in the audit log | One log | Anonymous traffic can flood the immutable trail | Separate `access_log` with anomaly escalation |

## Consequences

- **Positive:** one coherent rulebook for every non-login touchpoint. Each device is individually identifiable and revocable. Offline events stay provable. The anonymous surface is a sign-in prompt for every target kind, so it is easy to test. No touchpoint lets a labourer report a hazard or incident; the foreman raises it for the crew (owner ruling), so the earlier idea of an attributed kiosk hazard draft was removed. Stable reason codes make failures diagnosable from a log line and reproducible in a test.
- **Negative:** per-event signing needs a client signing library for each managed platform and a key-handling review. The two-person activation adds a step at site setup. Unattended QR scanning is weaker than biometrics and the design says so openly. Vendor terminals on the HMAC tier are a weaker credential class we choose to accept. A lost managed device that stays offline cannot receive its wipe command until it reconnects, so its cache stays on the device until then (mitigated by encryption and a keystore key, not eliminated). Revocation reaches an offline kiosk only at its next sync, and lost gate cards stay usable at offline gates for up to the list age limit.
- **Follow-ups:**
  - Leader reconciliation pass applies the "Required spec changes" table below.
  - Phase 3 builds `device_credential`, the signature verifier, the nonce cache, the `qr_public_status` view and the resolver, with tests for TH-1 to TH-9: tenant-isolation test for the resolver, uniform-response test for invalid, revoked and unknown tokens, replay test, skew test, stale-list test, revoked-device late-event test.
  - Add the reason codes to the error-code catalogue (ENGINEERING_STANDARDS §5).
  - Threat model D-12 aligns `docs/security/threat-model.md` §1.6 with this ADR (A-2, A-3 to A-5, T-22, T-23).
  - Resolve the PDPL items before any biometric or capture feature ships: biometric lawful basis and consent, IP-address retention for anonymous scans, and kiosk photo display (spec 06 Q-L7, UNVERIFIED). No legal default is invented here.
- **Revisit when:** native offline apps land (R2) and signed-in offline QR use needs a policy; a tenant needs QR resolution on its own domain; a vendor can do mutual TLS and a tenant requires it; unattended QR proves too weak in pilot data (many `VELOCITY_FLAG` or review rejections); or a regulator or the PDPL review sets rules for biometric or photo handling that change D3.

## Open questions

- **For the owner (business):** Withdrawn (L-042). The occupant question is closed: the platform ends at handover. The owner has already ruled on the other two questions: no anonymous drawing view, and no labourer hazard reports from a kiosk.
- **Legal (UNVERIFIED):** biometric lawful basis and consent, retention of IP data in access logs, and display of worker photos at kiosks all depend on the PDPL reading in spec 06 Q-L7.

## Required spec changes

For the leader's reconciliation pass. Nothing in the specs was edited by this ADR.

| Spec | Section | Change |
| --- | --- | --- |
| 01 | §6 R-24, §8.9, §12 AC-23 | Remove anonymous access. An anonymous scan reveals nothing (sign-in prompt only) for every target. R-24 loses "and, for printed drawings, the current-revision status". AC-23 becomes: given a printed-drawing QR and a signed-out phone, when scanned, then only the sign-in prompt is shown. `qr_code:scan` governs the signed-in redirect |
| 01 | §3.3, §4.2 | Add `device_credential` (public key, or the KMS-envelope-encrypted HMAC secret; state, rotation times, tenant, project, location, device id, attestation record) to §4.2. Add the three new permissions listed in the rows below |
| 01 | §3.3 permission catalogue | Add `qr_code:revoke` (the catalogue has `qr_code` with `view`, `generate`, `scan`). Add `attendance_device:approve` and `attendance_review:decide` (attendance resources are listed under spec 06). Move `attendance_device` and the attendance review entries from R3 to R2 (D6). Grant `attendance_device:approve` to a role other than the enroller's, and `attendance_review:decide` to timekeeper and security supervisor templates |
| 01 | §6, §12 | Add ingest rules for the signature profile (D1): required covered components, `created` window, nonce retention, DER to raw r and s signature conversion, `seq` gap detection, quarantine-only path for revoked keys, key attestation at enrolment, verifier cache TTL of at most 30 seconds |
| 06 | §6.1 | Unverified events never feed `AttendanceDay`, timesheets or payroll until confirmed. `source = manual` events need a supervisor co-sign (D3, D4) |
| 01 | §6 R-24 | Replace "opaque token" with the D2 token spec: 128 bits, CSPRNG, tag, key id and class marker, SHA-256 hash-only storage with a unique index, separate gate-card class, resolver with its own narrow DB role, uniform failure response with a latency floor, rate limits in the in-region resolver, `no-store`, and "an authenticated response is a superset of the anonymous one" |
| 01 | §10 hardware row, §2 (BP-17.3.3) | Replace "Device ingest API with device keys" with the D1 credential model: per-device keys and request and event signing, a restricted HMAC tier for vendor terminals, two-person activation, revocation in 60 seconds. Apply the D6 release ruling: the ingest API, device credentials and kiosk mode ship with the R2 worker slice, and hardware adapters in R3. PR #22 lists `attendance_device` as R3, which must move to R2 for the kiosk |
| 01 | §8.9 | Add the `qr_public_status` read model, single resolver host, and the `access_log` sink. State that hardware scanners are peripherals on an authenticated console |
| 01 | §12 | Add acceptance criteria for D1, D2 and D4: replayed event rejected, revoked device rejected within 60 seconds, late event from a revoked device quarantined, uniform response for invalid and revoked tokens, resolver tenant-isolation test |
| 02 | §3.2, §6.4 R-34 and R-35, §8.1 "Check a printed drawing" journey, §12.2 AC-17 and AC-18 | Remove the public minimal view. R-34: the QR token resolves to the drawing revision status for a signed-in user with the role and project access to that drawing (Current, Superseded by revision X, Withdrawn, Archived at closeout); anonymous scans get a sign-in prompt only. AC-17 and AC-18 apply to a signed-in permitted user. In §3.2 replace "Anyone with the link" with the roles that may view the drawing. Scans go to `access_log`. The journey screen is "Drawing QR status", behind sign-in |
| 02 | §4.1 `qr_token`, §5.5 | Replace the stored "token only" with the D2 structure: SHA-256 token hash (unique index), `key_id`, class marker, `revoked_at`, and a revoke action. A reprint issues a new token for the same target and old tokens keep resolving. Keep external-link tokens hashed (already specified) |
| 02 | §13.2 item 2 | Close the question: the anonymous-access position is D2, and resolution is on the platform resolver host in the UAE region |
| 04 | §6.4 R-32, §8.1 TBT journey | Define a "QR touchpoint" as a registered scanner device reading the worker card (D3). Add the `assurance` field to the recorded attendance. Reference device id and assurance in the audit entry |
| 04 | §5.6, §8.1 incident journey | Resolve "anyone scans the site QR" versus "any user": the site QR opens sign-in. No anonymous incident write in R1 |
| 04 | §5.9, §8.1 handover journey, §5.6 | Unit QR: withdrawn (L-042). Hazards and incidents: the foreman raises the observation for the crew; no labourer touchpoint reports them |
| 04 | §10 integrations row, §13.2 item 3 | Cite ADR-0010 as the owner of the device and QR design. Replace "R1 (QR and kiosk)" with the D6 ruling: R1 TBT attendance is presenter-recorded, and kiosk sign-on ships in R2 with the worker slice. Update §2.1 (BP-7.3.1) and R-32 the same way. Answer item 3: registry in spec 06, credentials and ingest in spec 01 |
| 04 | §6.4 R-33, §5.5 PTW team lists (U-21) | State that safety-critical rosters accept `device_verified` or `attended_qr` only (D3) |
| 06 | §4.1 `AttendanceDevice` | Add kinds `qr_scanner` and `handheld` (spec 04 and D3 need them), plus `status` values `pending`, `active`, `revoked`, `lost`, `activated_by`, `approved_by`, `revoked_at`, `credential_class` (`managed` or `vendor_hmac`). Keep `device_credential` out of this entity (spec 01 owns it) |
| 06 | §4.1 `AttendanceEvent` | Add `assurance` (D3), `verification` (`verified` or `unverified`) with `unverified_reason` and `verification_hint`, and `device_ts` beside `event_ts`. `source` should add `qr` |
| 06 | §6.1 R-5 | Cross-reference D4: staleness measured by monotonic time since receipt, unknown after reboot counts as stale, re-check on sync yields a hint but never auto-promotes. Add the buffer cap and "refuse visibly when full" |
| 06 | §6.1 R-10 | Note that idempotency is per device and event and that replay protection also uses the signature timestamp and nonce (D1) |
| 06 | §3.1 | Add `attendance_device:approve` (second approver at activation, never the enroller) and `attendance_review:decide` (review queue; `LATE_FROM_REVOKED_DEVICE` needs a security supervisor who is not the enroller) |
| 06 | §8.1 gate and visitor journeys, §10 | Peripherals (Emirates ID reader, scanners) attach to an authenticated console or enrolled kiosk and have no credential of their own (D1) |
| 06 | §7.1 | Add a row for kiosk display minimisation (D3) and cache contents on devices (D4), and for IP in access logs. Mark UNVERIFIED pending Q-L7 |
| 06 | §12 | Add acceptance criteria: two-person activation, revoked-device late event quarantined, buffer-full refusal, velocity flag |
| 06 | §2 (BP-8.2.1), §4.1 release, Q-T1, §13.2 | Apply D6: the device registry, enrolment and kiosk or QR attendance ship in R2 with the worker slice (Q-T1). Biometric, face and turnstile adapters stay R3. Close Q-T1 accordingly |

## Amendment 1 (2026-12-07, L-053): device attendance moves to R1

- **Status:** Accepted by the leader on 2026-12-07 (`docs/design/RULINGS.md` §6, "Device attendance"). This amendment is appended. D1 to D5 and the threat table stand as written, and nothing above this heading was edited.
- **Trigger:** the owner's message (L-053): "one more thing we need to add is attendance that is linked into devices they have on site. make sure its also built". Site attendance from the devices a site already runs is an R1 item with working code and a demo story. It is item 36 of the R1 sign-off list.
- **Design:** `docs/design/06-site-attendance.md` holds the tables, policies, API, slices and tests. This amendment holds the decisions that design relies on.

### A1. D6 is superseded: the release split

D6 is replaced by this table. The "R1" row of D6 (presenter-recorded attendance only) stays true as a fallback path and is not removed.

| Capability | D6 said | Now |
| --- | --- | --- |
| Device registry, enrolment with two-person activation (D1), credential rotation and revocation | R2 | **R1** |
| Signed ingest API, offline buffer and replay (D1, D4), the review queue (D4) | R2 | **R1** |
| Kiosk attendance and kiosk toolbox-talk or induction sign-on (D3), as an installable web route in kiosk mode | R2 | **R1** |
| Vendor terminals: biometric, face, card and turnstile readers, through the adapter port of A2 | R3 | **R1** (generic push protocol, CSV import and the demo simulator ship. A brand-specific adapter is added per client behind the same port) |
| The minimal worker deployment record that kiosk sign-on and the authorisation list need | R2 | **R1**. It is the `project_person` roster of the staff-documents design, which spec 06's `deployment` extends (design 06 section 2.7) |
| Attendance days, timesheets, time allocation, payroll and WPS | R3 | R3, unchanged. R1 shows presence, muster, late and absent views and manpower, computed from events on read |
| Weighbridge, GPS and the other non-attendance hardware | R3 | R3 and later, unchanged |

Native device clients (Android or iOS kiosk apps with hardware key attestation) are not an R1 deliverable. The R1 kiosk is a web route (design 06 section 6), and its device key is a non-extractable WebCrypto key. Section A6 records what that weakens.

### A2. The `AttendanceDeviceAdapter` port

Every terminal reaches the platform through one port, `AttendanceDeviceAdapter`, and one application service behind it, `AttendanceIngest` (the name spec 06 §10 already uses). An adapter turns a vendor's records into the normalised event of A4. It never writes a table, never holds a template and never decides what counts as attendance.

- **Push mode.** The terminal, or an edge gateway beside it, sends a signed webhook: `POST /v1/attendance-ingest` (a device authenticates as itself, and its project comes from the key id, confirmed against the device record). The credential is the HMAC tier of D1 (envelope-encrypted per-device secret). **The signing string is the prefix `pm-attendance-ingest-v1`, the key id, the timestamp (the `created` value), the nonce, and the SHA-256 of the RFC 8785 canonical JSON of the body**, compared in constant time. The key id contains the device id, and the body holds the batch id and every event, so the body is covered. This supersedes the MAC input of D1's HMAC tier, which did not cover the body, so a gateway could alter events.
- **Canonical body.** The server parses the raw body **once**. If the parse fails, or the body is not valid UTF-8, it returns the generic 401. It canonicalises that parsed object per RFC 8785, hashes the result, verifies the MAC, and then applies **only that same parsed object**. It never parses the raw bytes a second time, so what was signed is what is applied. The body must be I-JSON (RFC 7493): a duplicate member name is rejected (the parser must detect duplicate keys, or a pre-scan must), a lone surrogate is rejected, a number must be an integer within ±(2^53−1) as the schema enforces (any other number is `VALIDATION_FAILED`), and an unknown property is rejected by the strict schema. Because of the number range, `deviceSeq` is limited to 2^53−1 by the wire format, although the column is `bigint`.
- **Key id and lookup.** A device key id is `pmd1.<tenantId>.<projectId>.<deviceId>` (the device tables are scoped by tenant and project). The tenant and project in it only choose the scope of the read, because every table is under forced row-level security. It is a claim, not proof: trust comes from the signature, and the server uses the tenant and project of the device record it finds. The verifier sets the tenant through the core request context and reads the device under RLS. An unknown tenant, an unknown device and a bad signature return the same generic 401 with the same timing. There is no definer function for this step. A managed device (the R1 kiosk) uses the signature tier of D1 on the same route. The route is the same for both, and the credential class on the registry row decides which proof is checked. A terminal that cannot call a webhook uses pull mode.
- **Pull mode.** An edge gateway or a vendor cloud API is read by a **registered job role** (`pm_attendance_pull`) on a schedule, with a per-device cursor. The vendor connection secret is envelope-encrypted like the HMAC secret and is held only by the job role. Pulled records go through the same `AttendanceIngest` service. Their credential class is `vendor_pull`, and their assurance is `vendor_asserted`, because the platform trusts its own pull and the vendor's data, not a device signature. The job role is listed in the fitness registry with mutation tests, as ADR-0005 Amendment 2 requires for every registered job role.
- **CSV import.** A terminal that can only export a file is served by an upload to `POST /v1/projects/{projectId}/attendance/imports`, by a signed-in user with `attendance_event:create`. A per-device column mapping (saved once, with a sample) turns rows into events. Imported events carry `source = csv_import` and `assurance = vendor_asserted`. They count only after a **batch co-sign** by a different user holding `attendance_event:approve` (the rule for `source = manual` in D3, applied to a whole batch). A file whose hash was already imported is refused.
- **What an adapter may not do.** It may not skip signature or credential checks, set `verification`, lower a skew flag, or add a field that is not in A4. The ingest schema is strict: an unknown key is a 400.

### A3. No biometric data reaches the platform

- The device matches locally. The platform stores the device id, the device sequence, the worker reference, the device time, the server receive time, the direction and the verification method. It stores no template, no image and no raw sample, and it offers no setting to switch that on. This replaces the tenant opt-in sentence in D3 and in spec 06 §7.1 for R1. It does not remove the sentence: a later ADR can reopen it after the PDPL review.
- The ingest schema has no field that could carry one. A fitness test fails the build if a field named like a template, image, embedding, fingerprint, face or iris appears in an ingest schema, in an adapter's normalised event or in an events table. A request body above 16 KB per event, or an attachment on an attendance route, is refused.
- A match **confidence** from the vendor is a number, not biometric data, and is kept if the vendor sends it (D3). It is never used as an identity proof by the platform.
- Biometric lawful basis stays UNVERIFIED (spec 06 Q-L7). This design keeps the platform outside biometric processing, so the question still concerns the client's own device and its vendor, not our storage.

### A4. The event, idempotency and skew

| Field | Meaning |
| --- | --- |
| `deviceId` | The registry id of the device (D1). Never supplied by the body for tenant or project resolution: the verified credential decides tenant, project and location |
| `deviceSeq` | A per-device monotonic 64-bit integer. The pair (`deviceId`, `deviceSeq`) is the idempotency key. It replaces the key in spec 06 R-10 for ingest |
| `workerRef` | The opaque worker handle of the authorisation list (D4), or the terminal's own person id, mapped to a worker at enrolment through a per-device mapping table. An unmapped id is stored `unverified` with reason `WORKER_UNMAPPED` |
| `deviceTime` | The device clock at the moment of the scan, ISO 8601 UTC |
| `serverReceivedAt` | Set by the server on arrival. Never supplied |
| `direction` | `in` or `out` |
| `verificationMethod` | `device_verified` (a match on the device), `card`, `qr`, or `manual` (an entry by an attended user, which needs the co-sign of D3) |
| `confidence` | Optional, vendor-defined, 0 to 1 |
| `listState` | Optional, managed devices only: `fresh` or `stale`. A `stale` list (D4) makes the server store the event `unverified` with reason `LIST_STALE` |

- **Idempotency.** Ingest is idempotent on (`deviceId`, `deviceSeq`). A replay of the same event returns the stored result and writes nothing. The same pair with a different payload hash is rejected **per event** with the result reason `SEQUENCE_REUSED` and audited, because it means a tampered queue. The batch is not rolled back, and the response is 200 with one result per event. The apply step locks the device row (`SELECT ... FOR UPDATE`) before it reads the last sequence number. A gap in the sequence is stored and flagged `SEQ_GAP` (D1). The 60-second same-direction debounce of spec 06 R-10 stays a **separate rule**: it may mark the later event `debounced` at write time as a best-effort hint, and it deletes nothing, because events are append-only. The views compute their own debounce on read, and presence never depends on the marker.
- **Assurance.** The `assurance` of D3 is derived, never supplied: `device_verified` method gives `device_verified`. `qr` at a kiosk in attended mode gives `attended_qr`, otherwise `unattended_qr`. `card` and everything from a vendor credential class give `vendor_asserted`. `manual` is a user action with its own co-sign. A card or a QR proves possession, so none of them is accepted for a muster (D3, spec 06 R-56). Only `device_verified` and `attended_qr` are.
- **Skew.** There is **no time-based rejection**. A batch with a valid signature and any `created` value is accepted. Replay safety is the unique key (`deviceId`, `deviceSeq`) plus a stored hash of each event's payload. The nonce is an optional extra dedupe. `CLOCK_SKEW` is therefore no longer an authentication-failure reason of D5. Every upload batch carries `sentAtDeviceTime`. The server computes the batch skew as `sentAtDeviceTime - serverReceivedAt`, which is valid for an offline replay because it compares the device clock with the server at the moment of upload, not at the moment of the scan. If the absolute skew exceeds `attendance.max_skew_seconds` (product default 300, spec 01 OFF-9), every event of the batch is **kept and flagged** `CLOCK_SKEW`, is stored `unverified`, and goes to the review queue. The event's `deviceTime` is never rewritten, and the platform never "corrects" it. The skew in milliseconds is stored on the event. An event whose `deviceTime` is later than the batch's `sentAtDeviceTime` is flagged `TIME_AFTER_SEND` and stored `unverified`. For a managed device the verifier checks the signature of each event and the event keeps a SHA-256 of that signature and the key id, so an offline event stays provable.
- **Quarantine** for revoked devices, `LIST_STALE`, `WORKER_NOT_DEPLOYED` and `VELOCITY_FLAG` is unchanged from D4 and spec 06 R-51 to R-56.

### A5. The demo simulator

A simulator posts signed events for the seeded devices so the demo shows a live muster list, late arrivals and manpower in the daily log. It exists only under `DEPLOYMENT_PROFILE=demo`: the server refuses to start it in any other profile. The demo seed creates its job role `pm_attendance_demo`, and the production configuration validator refuses to start when its flag is set, when that role exists, or when a device row is marked simulated (the rule of the demo persona entry, ADR-0012). It signs with synthetic demo device keys and posts through the real ingest route, so the demo exercises the same verifier as a client site. It writes only synthetic workers, and it adds a visible "simulated" marker to the device record, never to an event.

### A6. Consequences of this amendment

- **Positive:** the demo and the first pilot show real gate data. One port serves every terminal. A vendor change touches one adapter.
- **Negative:**
  - The R1 kiosk is a web route. Its key is a non-extractable WebCrypto key in IndexedDB, with no hardware attestation. That is weaker than the managed tier of D1, and the registry marks such a kiosk `credential_class = managed_web`. Hardware-attested native clients stay a later release (revisit trigger below).
  - A site with a vendor terminal on the HMAC tier accepts the weaker credential class D1 already named.
  - CSV import is the weakest path. It always needs a co-sign.
  - Two grant rows per event cost storage. Design 06 section 11 sets a retention rule.
- **Revisit when:** a client needs hardware-attested kiosks, a vendor offers mutual TLS, many `CLOCK_SKEW` or `VELOCITY_FLAG` reviews appear in pilot data, or the PDPL review sets rules for biometric handling.

### A7. Required spec changes

| Spec | Change |
| --- | --- |
| 06 | Move the registry, enrolment, ingest, kiosk, adapters and the minimal deployment record to R1 (§1, §2, §4.1, §6.5, §10, §12, Q-T1). Add `credential_class` values `vendor_pull` and `managed_web`, `owner_org_id` on the registry row, `source` values `terminal`, `adapter` and `csv_import`, and the idempotency key of A4 in R-10 |
| 04 | R-32 and the TBT journey: kiosk and scanner attendance is R1, not R2 (§2.1, §10, §13.2 item 3) |
| 01 | §10 hardware row: the ingest API, device credentials and kiosk mode ship in R1. Add the `vendor_pull` and `managed_web` credential classes to the credential record |
| Design 03 | `dsr_manpower_lines.source = attendance_derived` is R1, not R3 (design 06 section 8.3) |

### A8. Open questions

- **Legal, UNVERIFIED:** biometric lawful basis and consent under the PDPL, and retention of attendance events. Neither is decided here (spec 06 Q-L7).
- **For the leader:** the retention period of attendance events (design 06 section 11, question AQ-1), and whether a hardware-attested native kiosk client belongs in a later release.

## Amendment 2 (2026-12-21, L-055): vendor adapters come after R1

L-055: attendance is integrated later, through the API of whatever system each site installs.

- **R1 ships** the vendor-neutral signed ingest API (push mode), device enrolment and the kiosk, with the CSV import and the demo simulator.
- **Not in R1:** any vendor or brand adapter, and pull mode from a gateway or a vendor API (amendment 1, A1 and A2).
- A later adapter maps one vendor's API or export onto the existing ingest contract and never changes that contract.

Amendment 1's decision text is not rewritten. Where it places an adapter or pull mode in R1, this amendment replaces the release.
