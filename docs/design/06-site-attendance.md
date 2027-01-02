# Design 06: Site attendance from devices, R1

- **Status:** Draft for leader review
- **Implements:** ledger L-053 ("attendance that is linked into devices they have on site. make sure its also built"), `docs/design/RULINGS.md` §6 "Device attendance" (on the leader branch until PR #114 merges), and ADR-0010 Amendment 1. It turns the target design of ADR-0010 D1 to D5 into R1 tables, routes, jobs and tests. R1 sign-off item 36.
- **Reads with:** ADR-0010 (D1 to D5 and Amendment 1); spec 06 §4.1 (`attendance_device`, `attendance_event`, `worker`, `deployment`), R-5, R-10, R-51 to R-62, AC-12, AC-40, AC-41 and AC-44 to AC-57; spec 04 R-32 and R-33; spec 01 §10 (ingest) and OFF-9 (clock skew); ADR-0005 Amendments 2 and 4 (classes TEN, WSH, GRT, PRV; the grant functions); ADR-0013 (outbox); ADR-0015 (planner); ADR-0017 (document jobs); ADR-0018 (observability); `docs/api/conventions.md`; `docs/design/staff-and-company-documents.md` (`project_person`, `person_site_status`, the threshold of 5); `docs/design/03-meetings-and-daily-logs.md` (manpower lines).
- **Binding inputs:** L-026, L-032, L-040, L-046, L-053 and the leader rulings of `docs/design/RULINGS.md` (R1 to R10 and §6).
- **Parallel work:** a code worker builds slice 1 (registry, enrolment and signed ingest) from ADR-0010 as it stands. Section 12 lists every shape in this design that goes beyond the ADR, marked **(Δ)**, so that worker can reconcile.

This is a technical design, not a spec or an ADR. It changes no catalogue and no integration map. Everything it needs from them is in section 14. No permission, event or error code is used as if it already existed: new ones are marked **(requested)** or **(new)**.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Decisions in one page

| #     | Decision                                                                                                                                                                                                                                                                                                                                                                                                                       | Why                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| AD-1  | One module `attendance` in `apps/api/src/modules/attendance/`, split into `devices`, `enrolment`, `ingest`, `adapters`, `kiosk`, `presence`, `review` and `imports`. One public `index.ts` (Std §2). Spec 06's `workforce` module owns the registry entity, and this module implements it.                                                                                                                                     | One owner for the device path                                                        |
| AD-2  | **Two steps on ingest.** The verifier checks the credential and writes a row to `attendance_inbox`. A `SECURITY DEFINER` function then applies the batch to `attendance_events`. Neither the API role nor the adapters write events directly.                                                                                                                                                                                  | Replays are idempotent in the inbox. A bug in a route cannot forge an event          |
| AD-3  | **Events are class GRT with two grantees**: the organisation that owns the device (`originator`) and the worker's employer (`addressee`), written through the platform grant function. Review decisions are a GRT sibling. The registry, the settings and the headcount projection are WSH. Credentials and the inbox are readable by no party. The vendor mapping and the imports are PRV, readable only by the device owner. | Leader ruling §6. Rows with a named worker are personal data                         |
| AD-4  | **Headcounts for everyone else.** A viewer who is neither the device owner nor the employer reads `attendance_headcount` (WSH): a per-employer count for an employer with at least 5 people on the project. All smaller employers fold into one pooled row, shown only if it holds at least 5. The threshold is the staff-documents rule, tenant-configurable upward only.                                                     | Same rule as `org_status_count`. Small cells leak a person's presence                |
| AD-5  | **No biometric data and no money.** No table here has a template, image, embedding, raw sample or amount column. A fitness test enforces both. Payroll reads attendance later through its own CON or PRV records.                                                                                                                                                                                                              | A3 of the amendment. R7 and R9                                                       |
| AD-6  | **Enrolment needs two people.** A device is created `pending` with a one-time code, and a different user activates it through a definer function that checks the separation. Tenants cannot turn it off for biometric, face, turnstile or kiosk devices.                                                                                                                                                                       | D1, spec 06 R-54                                                                     |
| AD-7  | **The R1 kiosk is an installable web route in kiosk mode** with a non-extractable WebCrypto key pair in IndexedDB. Its registry credential class is `managed_web` **(Δ)**. A key held by a browser is weaker than a hardware-attested one, and the registry says so.                                                                                                                                                           | A1 and A6 of the amendment                                                           |
| AD-8  | **Offline buffer and replay.** The kiosk signs each event at capture, queues it in IndexedDB (cap 10,000, refuses visibly when full), and uploads in order in batches of at most 200. Replay is idempotent on (`device_id`, `device_seq`).                                                                                                                                                                                     | D4, A4                                                                               |
| AD-9  | **No attendance day in R1.** Presence, muster, late and absent are computed on read from confirmed events. `attendance_day`, timesheets and payroll stay R3.                                                                                                                                                                                                                                                                   | RULINGS §6, spec 06 R-51                                                             |
| AD-10 | **Unverified never counts, but it is never hidden from the people who run the gate.** An unverified event is excluded from presence counts, the accounted-for muster, manpower and headcounts until a reviewer confirms it. It appears by name in the muster list "possibly on site, not confirmed", visible only to the device owner and the employer, and in a "pending review" count.                                       | Spec 06 R-51. A worker whose `in` is pending must not vanish from an evacuation list |
| AD-11 | **The muster counts only `device_verified` and `attended_qr`.** A card or an unattended QR proves possession, so it never makes a worker "accounted for".                                                                                                                                                                                                                                                                      | D3, spec 06 R-56                                                                     |
| AD-12 | **Manpower reaches the daily log through a port**, `AttendanceManpower.get`, and a draft line carries `source = attendance_derived`. The reporting organisation can edit it.                                                                                                                                                                                                                                                   | Design 03 reserved this field for R3. It is pulled to R1                             |
| AD-13 | **Errors follow R1 to R6.** `409` only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`. Every other business rule is `422` with its own code. A hidden path id is `404 NOT_FOUND`, a hidden body id is `422 REFERENCE_INVALID`, a refused separation-of-duties check is `403 FORBIDDEN`. Devices get a generic `401` and the reason goes to the audit log.                                                  | RULINGS §4, D5                                                                       |
| AD-14 | **The demo simulator posts through the real ingest route** with synthetic device keys, only under `DEPLOYMENT_PROFILE=demo`.                                                                                                                                                                                                                                                                                                   | A5 of the amendment                                                                  |

## 1. Scope

### 1.1 In scope for R1

| Capability                                                                                                                                                     | Source                 | Section |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------- |
| Device registry for the kinds `kiosk`, `qr_scanner`, `handheld`, `biometric`, `face`, `turnstile` and `card_reader`, with a location and an owner organisation | Spec 06 §4.1           | 2.4     |
| Enrolment with a one-time code and two-person activation, credential rotation, revocation within 60 seconds, "report lost"                                     | D1, R-54, R-55         | 3       |
| Signed ingest over HTTP for managed web kiosks (signature tier) and vendor terminals (HMAC tier), with a quarantine path for revoked devices                   | D1, A2                 | 4, 7    |
| A CSV import with a batch co-sign (pull mode and vendor adapters come after R1, L-055)                                                                         | A2                     | 5       |
| Events with idempotency, skew flag, derived assurance and the review queue                                                                                     | A4, R-51 to R-56       | 2.5, 6  |
| The kiosk route: clock in or out, toolbox talk and induction sign-on, offline buffer, authorisation list                                                       | D3, D4                 | 8       |
| Live on-site list, muster list, late and absent views, per-employer headcounts, manpower for the daily log and the dashboards                                  | L-053, RULINGS §6      | 9       |
| Audit events, metrics, notifications, retention                                                                                                                | D5, ADR-0018, ADR-0015 | 10, 11  |
| The demo story and the simulator                                                                                                                               | A5                     | 13      |

### 1.2 Deferred or owned elsewhere

| Item                                                                      | Where                                                                                       |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `attendance_day`, `time_allocation`, timesheets, overtime, payroll, WPS   | Spec 06, R3                                                                                 |
| Weighbridge, GPS, vehicle and visitor gate passes, the Emirates ID reader | Spec 06 R3 and later                                                                        |
| A brand-specific vendor adapter and pull mode                             | After R1 (L-055, ADR-0010 Amendment 2). Added per client, onto the existing ingest contract |
| Native Android or iOS kiosk with hardware key attestation                 | A later release (revisit trigger of the amendment)                                          |
| Worker photos at the kiosk                                                | Not in R1 (question AQ-3)                                                                   |
| Biometric lawful basis under the PDPL                                     | UNVERIFIED, spec 06 Q-L7. This design stores no biometric data                              |

### 1.3 Non-goals

- The platform never matches a face or a fingerprint, and it never stores one.
- A kiosk never takes a hazard, incident or defect report (R-57).
- A worker never signs from a personal phone (R-58).
- A party other than the device owner and the employer never sees a named event.

## 2. Data model

### 2.1 Conventions that apply to every table below

- **Tenancy.** Every table has `tenant_id uuid NOT NULL` and, except `device_credentials`, `project_id uuid NOT NULL`. Row-level security is `ENABLE` plus `FORCE`. Each table has one class in the registry (R9). Policies never use `OR`. The participant, organisation and project come from the `app.*` settings the request context sets once per transaction. Modules never set them.
- **Names.** Columns are `snake_case`. JSON is `camelCase` (R1). Enumerations are `text` with a `CHECK`.
- **Envelope.** `id uuid`, `created_at`, `created_by` (null for a device or a job), `row_version integer NOT NULL DEFAULT 1` where a row is edited. Concurrency uses `If-Match` and `rowVersion` (R2).
- **Composite foreign keys** carry `(tenant_id, project_id, id)`.
- **No biometric column and no money column.** The fitness test of section 11 fails the build if a column or an ingest schema field is named like a template, image, embedding, fingerprint, face, iris, wage, rate or amount.
- **Time.** `timestamptz` in UTC. A local day is the Asia/Dubai calendar day. `device_time` is stored as received and never rewritten.
- **Append-only.** `attendance_events`, `attendance_event_decisions` and `attendance_inbox` take no `UPDATE` or `DELETE` from any role except the retention job (section 11), and a trigger blocks them for everyone else.

### 2.2 Table classes

| Table                          | Class                                                      | Who reads                                            | Who writes                                                                     |
| ------------------------------ | ---------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| `attendance_settings`          | WSH                                                        | Every project party                                  | `attendance_device:manage` holders, through the route                          |
| `attendance_devices`           | WSH                                                        | Every project party (no secret, no worker)           | Route for name and location. Status columns only through the definer functions |
| `device_credentials` (spec 01) | TEN, policy `TO pm_ingest` only                            | The verifier                                         | The enrolment and rotation definers                                            |
| `attendance_inbox`             | TEN, policy `TO pm_ingest` and `TO pm_attendance_def` only | The apply function                                   | The verifier                                                                   |
| `attendance_events`            | GRT                                                        | The device owner and the employer, by grant          | The apply function only                                                        |
| `attendance_event_decisions`   | GRT (sibling of the events, same two grantees)             | Same                                                 | The review definer                                                             |
| `attendance_headcount`         | WSH                                                        | Every project party                                  | The apply function only                                                        |
| `attendance_device_worker_map` | PRV (owner = the device owner)                             | The device owner                                     | `attendance_device:manage` holders                                             |
| `attendance_imports`           | PRV (owner = the device owner)                             | The device owner                                     | The import route and the co-sign definer                                       |
| `attendance_auth_list_issues`  | WSH                                                        | Every project party (metadata only, no list content) | The list builder job                                                           |

`attendance_review_queue_view` and `attendance_event_state_view` are `security_invoker` views over the tables above. They are not tables and have no class.

Two points follow from R9. First, a derived row never moves to a table of another class: the headcount is WSH and holds counts only, and the named events stay GRT. Second, an event holds no amount, so no CON sibling exists.

### 2.3 Roles

| Role                      | Kind                                                                                                                | Holds                                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pm_app`                  | Request role                                                                                                        | `SELECT` on the WSH and GRT tables above. `INSERT` and `UPDATE` on `attendance_settings` and on the non-status columns of `attendance_devices`. `EXECUTE` on the definer functions. Nothing on `device_credentials`, `attendance_inbox` or the vendor secret columns |
| `pm_ingest`               | `NOLOGIN`, used with `SET LOCAL ROLE` by the verifier, after the request context has set the tenant from the key id | `SELECT` on `device_credentials` and `attendance_devices`. `INSERT` on `attendance_inbox`. Policies carry only the tenant and project predicate read from the transaction. It looks up the device under RLS like any other read                                      |
| `pm_attendance_def`       | `NOLOGIN`, owner of the definer functions                                                                           | The grants each function needs, and one policy `TO pm_attendance_def` per table with the tenant and project predicate only (the ADR-0016 condition h pattern)                                                                                                        |
| `pm_attendance_pull`      | Registered job role                                                                                                 | Pull-mode polling (section 5.2)                                                                                                                                                                                                                                      |
| `pm_attendance_authlist`  | Registered job role                                                                                                 | Builds authorisation lists (section 8.4)                                                                                                                                                                                                                             |
| `pm_attendance_retention` | Registered job role                                                                                                 | The retention purge (section 11)                                                                                                                                                                                                                                     |
| `pm_attendance_demo`      | Registered job role, created by the demo seed only                                                                  | The simulator (section 13). The production configuration validator refuses to start if this role exists, as well as when a row has `is_simulated`                                                                                                                    |

Each definer function pins `search_path`, revokes `EXECUTE` from `PUBLIC`, takes no tenant argument, is listed in the fitness registry and has mutation tests (R10).

### 2.4 Devices and settings (WSH)

#### `attendance_devices`

| Column                                                                       | Notes                                                                                                                                                                                 |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `tenant_id`, `project_id`, `ref`                                       | `DEV-<project>-<seq>` through `NumberingService.allocateNumber`                                                                                                                       |
| `kind`                                                                       | `kiosk`, `qr_scanner`, `handheld`, `biometric`, `face`, `turnstile`, `card_reader` (the last is **(Δ)**: spec 06 lists six kinds)                                                     |
| `vendor`, `model`, `serial_no`                                               | Free entry, not searched                                                                                                                                                              |
| `location_id`                                                                | The gate or zone (spec 01 location tree)                                                                                                                                              |
| `owner_org_id` **(Δ)**                                                       | The organisation that runs the device. It is the `originator` grantee of every event. Defaults to the enroller's organisation. Must be a contractor-side party or the host            |
| `mode` **(Δ)**                                                               | `unattended` or `attended`                                                                                                                                                            |
| `credential_class`                                                           | `managed_web` **(Δ)**, `managed`, `vendor_hmac`, `vendor_pull` **(Δ)**                                                                                                                |
| `status`                                                                     | `pending`, `active`, `revoked`, `lost`                                                                                                                                                |
| `enrolled_by`, `approved_by`, `activated_at`, `revoked_at`, `revoked_reason` | `approved_by` differs from `enrolled_by` (a `CHECK` and the definer)                                                                                                                  |
| `last_seq` **(Δ)**                                                           | Highest `device_seq` accepted, for gap detection                                                                                                                                      |
| `last_seen_at`, `auth_list_synced_at`, `app_version`                         | From the heartbeat                                                                                                                                                                    |
| `is_simulated` **(Δ)**                                                       | True only for demo devices the simulator drives. The production configuration validator refuses a tenant that holds one, and refuses to start if the role `pm_attendance_demo` exists |
| `row_version`                                                                |                                                                                                                                                                                       |

Unique `(tenant_id, project_id, serial_no)` where `serial_no` is not null. A device cannot move: relocating is revoke and re-enrol (D1).

#### `attendance_settings` (one row per project) **(Δ)**

`shift_start_local time`, `late_grace_minutes int`, `absent_after_minutes int`, `max_skew_seconds int` (product default 300), `auth_list_max_age_minutes int` (product default 240, spec 06 R-5), `velocity_window_minutes int`, `debounce_seconds int` (default 60, R-10), `headcount_threshold int` (default 5, tenant-configurable upward only, a `CHECK` of at least 5), `heartbeat_missed_minutes int` (default 15), `event_buffer_cap int` (default 10000), `max_shift_hours int` (default 16, the lookback of the on-site list and the muster). Every default is a product default, not a legal value. None of them holds a wage.

### 2.5 Events (GRT)

#### `attendance_events`

**Built in M10-2a as `attendance_event`.** Where the code differs from this table, the code
and [named-people-privacy.md](named-people-privacy.md) section 3 win:

- The holder of the worker is the `originator`, not the device owner (AQ-11, leader ruling).
- `pm_grants.record_attendance_event(device, seq)`, owned by `pm_grant_definer`, makes the
  event and both grants. There is no `pm_attendance_def` role and no registered grant source.
- An event with no holder and nobody acting for its device is stored with no grant.
- The event id starts with the device time (UUIDv7 layout), so the list walks the reader's own
  grants newest first.
- The reference is the platform worker id. The vendor map is M10-4a.
- M10-2a slice B: an entry typed by hand is an `attendance_event` with no device, inserted by
  the holder of the worker. Its co-signing is `attendance_event_decision`, a part of the event
  with no grants of its own, one per event. The queue holds hand entries only; decisions on a
  device's unverified events are not built.
- Not yet built: `ref`, `source`, `verification_hint`, `debounced`, `VELOCITY_FLAG`,
  `TIME_AFTER_SEND`, signatures, `confidence`, `batch_id`, `import_id`, `cosigned_by`, the
  per-event audit line of a device's event and the headcount refresh.

| Column                                                | Notes                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `tenant_id`, `project_id`, `ref`                | `ATT-<project>-<seq>`                                                                                                                                                                                                                                                                                                       |
| `device_id`, `device_seq bigint` **(Δ)**              | The wire format limits `device_seq` to 2^53−1 (section 4.1). Unique `(tenant_id, project_id, device_id, device_seq)`: the idempotency key (A4)                                                                                                                                                                              |
| `worker_id`                                           | Composite foreign key to spec 06 `worker`. Null when the reference could not be resolved (reason `WORKER_UNMAPPED`)                                                                                                                                                                                                         |
| `employer_org_id`, `device_owner_org_id` **(Δ)**      | Copied at write time from the worker's `project_person` row and from the device. They are the two grantees                                                                                                                                                                                                                  |
| `direction`                                           | `in` or `out`                                                                                                                                                                                                                                                                                                               |
| `verification_method`                                 | `device_verified`, `card`, `qr`, `manual`                                                                                                                                                                                                                                                                                   |
| `assurance`                                           | `device_verified`, `attended_qr`, `unattended_qr`, `vendor_asserted`, derived by the apply function (A4). `presenter_asserted` never appears here                                                                                                                                                                           |
| `source`                                              | `kiosk`, `terminal`, `adapter_push`, `adapter_pull`, `csv_import`, `manual`                                                                                                                                                                                                                                                 |
| `verification`                                        | `verified`, `unverified`                                                                                                                                                                                                                                                                                                    |
| `unverified_reason`                                   | `LIST_STALE`, `LATE_FROM_REVOKED_DEVICE`, `WORKER_NOT_DEPLOYED`, `WORKER_UNMAPPED`, `VELOCITY_FLAG`, `CLOCK_SKEW`, `TIME_AFTER_SEND`, `SEQ_GAP`, `IMPORT_PENDING_COSIGN`, `MANUAL_PENDING_COSIGN`, `EMPLOYER_INACTIVE`                                                                                                      |
| `verification_hint`                                   | `would_pass` or `would_fail:<reason code>` (D4), set on sync                                                                                                                                                                                                                                                                |
| `device_time`, `received_at`, `skew_ms`, `clock_skew` | `device_time` as sent. `received_at` by the server. `skew_ms` is the batch skew (A4)                                                                                                                                                                                                                                        |
| `debounced`                                           | Advisory and best effort: set at write for the later of two same-direction events inside the debounce window. The views compute their own debounce on read, and presence never depends on this column                                                                                                                       |
| `signature_sha256`, `key_id`                          | For a managed device's event: the SHA-256 of the event signature the verifier checked, and the key that signed it. Null for other credential classes. **On the HMAC tier there is no per-event signature, so it is null there**: the MAC covers the whole body only, and only RFC 9421 devices give provable offline events |
| `confidence numeric(4,3) NULL`                        | Vendor match confidence, 0 to 1                                                                                                                                                                                                                                                                                             |
| `batch_id`, `import_id NULL`                          | Link to the upload batch and the CSV import                                                                                                                                                                                                                                                                                 |
| `cosigned_by NULL`                                    | Required for `source = manual` and for an event of an imported batch                                                                                                                                                                                                                                                        |
| `created_at`                                          |                                                                                                                                                                                                                                                                                                                             |

Indexes: `(tenant_id, project_id, worker_id, device_time)`, `(tenant_id, project_id, device_id, device_seq)` unique, and a partial `(tenant_id, project_id, received_at) WHERE verification = 'unverified'` for the review queue. There is no `raw_ref` and no payload column: the signed canonical bytes live only in the inbox and are purged with it (section 11).

#### `attendance_event_decisions` (GRT)

`event_id`, `decision` (`confirmed`, `rejected`), `reason`, `decided_by`, `decided_at`, `bulk_id NULL`, `hint_at_decision`. Insert-only. The same two grantees as the event. The **effective state** of an event is `attendance_event_state_view`: its own `verification`, overridden by its latest decision. A rejected event never counts.

#### Grants

The apply function writes two `record_party_grant` rows per event through the platform grant function (ADR-0005 Amendment 2, called `grantRecordParty` here, the exact name belongs to the tenancy slice): `record_type = 'attendance_event'`, the device owner as `originator` and the employer as `addressee`. If both are one organisation, the second insert is skipped. A decision gets the same two grants with `record_type = 'attendance_event_decision'`. The platform grant function accepts a registered source, `attendance_ingest`, for these two record types. That source writes exactly the device-owner and employer grantees of the event and nothing else: a call that names any other organisation, or any other record type, is refused. It has a fitness entry and a mutation test (AM-17). Nothing else writes these grants, and a participant removed from the project loses them in the same transaction.

```sql
-- GRT policy for attendance_events (SELECT only; pm_app holds no write grant)
CREATE POLICY party_isolation ON attendance_events
  AS RESTRICTIVE FOR SELECT TO pm_app
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM record_party_grant g
           WHERE g.tenant_id   = attendance_events.tenant_id
             AND g.project_id  = attendance_events.project_id
             AND g.record_type = 'attendance_event'
             AND g.record_id   = attendance_events.id
             AND g.org_id      = nullif(current_setting('app.party_org_id', true), '')::uuid)
  );

-- The apply function's own role sees only the tenant and project
CREATE POLICY apply_scope ON attendance_events
  AS PERMISSIVE FOR INSERT TO pm_attendance_def
  WITH CHECK (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid);
```

### 2.6 The headcount projection (WSH)

#### `attendance_headcount`

**What may be published is set by [named-people-privacy.md](named-people-privacy.md) section 5**,
which replaces the summary below where they differ: every line, the trades inside a company
included, also depends on which organisations hold the records. The refresh applies those rules, as
`roster_deployed_headcount()` already does for deployed counts.

`id`, `tenant_id`, `project_id`, `day date`, `employer_org_id uuid NULL`, `trade_code text NULL`, `is_pool boolean`, `on_site_count int`, `present_today_count int`, `total_deployed int`, `computed_at`. It names nobody. **Rule:** a row exists for an employer only if that employer has at least `headcount_threshold` workers deployed on the project. All smaller employers fold into one pooled row (`employer_org_id` null, `is_pool` true, labelled "other employers"), shown only if the pool holds at least the threshold. **The refresh never writes a pooled row whose `total_deployed` is below the threshold, and it deletes one that has fallen below it.** Counts use only effective-verified events. The apply function recomputes the rows of the affected employer and of the pool in the same transaction as each batch. No other code writes it. The device owner and the employer do not read it for their own workers: they read the named views of section 9.

### 2.7 The minimal worker deployment record

Spec 06's `deployment` is the **`project_person`** roster of the staff-documents design (its question T-4, answered the way that design proposes): `worker_id`, `project_id`, `employer_org_id`, `from_date`, `to_date`, `status` (`planned`, `active`, `ended`). Attendance reads it, and writes nothing to it. A worker is "deployed" when a row is `active` on the project for the event date. This design adds no `deployment` table. A zone-level location is not part of R1 (spec 06 §4.1 edit). The identity-light `worker` core (name, employer, trade, status; no wage, no identifier) is pulled to R1 by the staff-documents design, and attendance needs nothing else of it.

### 2.8 Vendor mapping and imports (PRV)

- **`attendance_device_worker_map`**: `device_id`, `external_person_id` (the terminal's own person or badge number), `worker_id`, `mapped_by`. Unique `(tenant_id, device_id, external_person_id)`. Owner organisation is the device owner. A terminal that cannot hold the platform's worker handle sends its own id, and this table resolves it. An unmapped id is stored unverified with `WORKER_UNMAPPED`.
- **`attendance_imports`**: `id`, `device_id`, `file_hash` (unique per device), `row_count`, `uploaded_by`, `status` (`pending_cosign`, `approved`, `rejected`), `cosigned_by`, `column_mapping_id`. Owner organisation is the device owner.

## 3. Enrolment, activation, rotation and revocation

### 3.1 Enrolment flow

1. A user with `attendance_device:manage` creates the device (`POST /attendance/devices`). It is `pending`. The response shows a one-time enrolment code, valid 15 minutes. Only `SHA-256(code)` and the expiry are stored on `device_credentials`.
2. The person at the device opens `/kiosk/enrol`, enters the code, and the browser generates an ECDSA P-256 key pair with `extractable: false` and stores it in IndexedDB. The device calls `POST /attendance/enrol` with the code and the public key. The route is rate-limited per source IP and per code. A wrong or expired code is `422 ENROLMENT_CODE_INVALID` **(new)** with one uniform body for both cases.
3. The device stays `pending`. A different user holding `attendance_device:approve` calls `POST /attendance/devices/{id}/approve`. The definer `attendance_activate_device` refuses when `app.user_id = enrolled_by` (`403 FORBIDDEN`, audited) and refuses a device whose enrolment has not arrived (`422 DEVICE_NOT_ENROLLED` **(new)**). It sets `status = active` and writes `device.activated` with both users.
4. A vendor terminal on the HMAC tier gets a per-device secret shown **once**, at creation, encrypted under the environment's KMS key (ADR-0010 D1). A terminal in pull mode gets its vendor connection secret stored the same way and readable only by `pm_attendance_pull`. A CSV-only terminal needs no credential, only a registry row and a column mapping.

### 3.2 States

```mermaid
stateDiagram-v2
    [*] --> pending: create
    pending --> active: enrolled, then approved by a different user
    pending --> revoked: cancelled
    active --> suspended: suspend
    suspended --> active: resume, by another user
    suspended --> revoked: revoke
    active --> revoked: revoke
    active --> lost: report lost
    lost --> revoked: confirm
    revoked --> [*]
```

**Suspension and resume.** A suspension as `lost`, `stolen` or `compromised` retires the device's credential at once, as a revocation for those reasons does, and the device is never resumed: revoke it and register the device again. A suspension for any other reason keeps the credential, and scans made while it lasted are accepted as ordinary ones after the resume, because they are pay evidence. When each suspension began and ended is read from the audit events `device.suspended` and `device.resumed` of the device.

### 3.3 Rotation, revocation and loss

- **Rotation.** A managed web key rotates every 12 months or on demand. The device signs a rotation request with the old key and the new public key. Both keys verify for 7 days. An HMAC secret rotates with a 24-hour dual-valid window. The registry owner is warned 30 days ahead (`device.key_expiring`).
- **Revocation.** `POST /attendance/devices/{id}/revoke` sets `revoked` through the definer `attendance_revoke_device`. The verifier reads the credential state with a cache of at most 30 seconds, so the effect is within 60 seconds (R-55). A revoked device may call only `POST /attendance/quarantine-ingest`. Every other device route returns `403 DEVICE_REVOKED` **(new)**.
- **Report lost.** Sets `lost` and revokes at once. The kiosk wipes its local queue's key material and its cached list when it next contacts the server and learns the state. Until then the cache stays encrypted under a non-extractable key.
- **Heartbeat.** `device.heartbeat_missed` fires when a device has been silent for `heartbeat_missed_minutes` during site hours. The registry owner is notified through the planner.

## 4. Signed ingest

### 4.1 Verification order

1. **Read the tenant from the key id.** A device presents a key id of the form `pmd1.<tenantId>.<projectId>.<deviceId>` (lower-case UUIDs; the project is needed because the device tables are WSH, scoped by tenant and project) in the header `X-Device-Key-Id` (and as `keyid` in the RFC 9421 tier). The tenant in the key id is a **claim that only chooses the scope of the read**, never proof. Every table is under forced row-level security (R10 allows no tenantless lookup), so the verifier needs a tenant to read the device with. It asks the core request context to set `app.tenant_id`, which it never sets itself, and it looks up the device and its credential under RLS as any other read, continuing as `pm_ingest`. There is no definer function for this step and no new global table. Trust comes from the signature, which only the holder of the device secret can produce. The server then uses the tenant and project **of the device record it found**, never the request.
2. **One answer for every failure.** An unknown tenant, an unknown device, a malformed key id and a bad signature all return the same generic `401` with the same body and the same timing: for an unknown tenant or device the verifier runs a signature comparison against a fixed dummy secret, so the signature comparison is the same. The timing of the whole request is bounded by a **per-key-id rate limit** and added jitter rather than made identical, because the database round trip differs (question AQ-10 records that a timing test is a later hardening step). The reason (`DEVICE_UNKNOWN`, `SIGNATURE_INVALID`, `REPLAY_DETECTED`) goes to the audit log only. The project in the key id must equal the device record's project, otherwise the same generic `401`. The body never names a tenant or a project.
3. **Check the state.** `active`, or revoked or lost for the quarantine route only. A failure is a generic `401` with a request id. The reason (`DEVICE_REVOKED` for a revoked device on any other route) goes to `device.auth_failed` in the audit log (D5). `CLOCK_SKEW` is not an authentication failure.
4. **Verify the signature.**
   - **Managed web, signature tier:** RFC 9421 over `@method`, `@target-uri` and `content-digest`, with `created`, `keyid`, `alg=ecdsa-p256-sha256` and a fixed `tag`. WebCrypto already returns the raw `r||s` form, so the DER conversion of D1 applies only to native clients. The verifier also checks the signature of **each event** with the device public key and stores `SHA-256(signature)` and the `key_id` on the event, so the claim that an offline event stays provable is backed by a record. A bad event signature rejects that event only (result `rejected`, reason `EVENT_SIGNATURE_INVALID`).
   - **HMAC tier, as slice 1 builds it (PR #132):** headers `X-Device-Key-Id`, `X-Device-Timestamp` (Unix seconds, the `created` value), `X-Device-Nonce` and `X-Device-Signature` (`base64url(HMAC-SHA256(secret, signingString))`). The signing string is five lines joined by a newline: the prefix `pm-attendance-ingest-v1`, the key id, the timestamp, the nonce, and the lower-case hex SHA-256 of the RFC 8785 canonical JSON of the body. The key id contains the device id, and the body (which holds the batch id and every event with its `deviceSeq`) is covered by the digest, so a gateway cannot alter an event without breaking the MAC. The MAC is compared in constant time. The secret is the 32-byte device secret, shown once and held sealed (`sealing_key_id`, bound to its row by additional authenticated data).
   - **Canonical body.** The server parses the raw body **once**. If the parse fails, or the body is not valid UTF-8, it returns the generic 401. It canonicalises that parsed object per RFC 8785, hashes the result, verifies the MAC, and then applies **only that same parsed object**. It never parses the raw bytes a second time, so what was signed is what is applied. The body must be I-JSON (RFC 7493): a duplicate member name is rejected (the parser must detect duplicate keys, or a pre-scan must), a lone surrogate is rejected, a number must be an integer within ±(2^53−1) as the schema enforces (any other number is `VALIDATION_FAILED`), and an unknown property is rejected by the strict schema. Because of the number range, `deviceSeq` is limited to 2^53−1 by the wire format, although the column is `bigint`.
5. **No time-based rejection.** A batch with a valid signature and any `created` value is accepted. Clock skew is never a reason to refuse an upload, because a kiosk that runs 12 minutes fast must still be able to upload (A4 of the amendment). Its events are flagged `CLOCK_SKEW` in the apply step instead. **Replay safety** is the unique inbox key (`device_id`, `device_seq`) together with a stored SHA-256 of each event's payload. A replay of an event with the same payload is a `duplicate`. The nonce is an optional extra dedupe, not a requirement. Nobody can create a replayed batch with new sequence numbers without the device's key, because the sequence numbers are inside the signed body.
6. **Scope.** A device credential can do only these things: ingest and quarantine-ingest, send a heartbeat, rotate its key, and read its authorisation list and the open toolbox-talk sessions of its own location.
7. **Idempotency store.** The inbox key is the idempotency store, not the request `Idempotency-Key`. A device event batch has no `Idempotency-Key` header. This is a deviation from R6 for device routes (question AQ-4).
8. **Write the inbox rows** (one per event, each with its payload hash), then call `attendance_apply_batch(batchId)`.

### 4.2 The apply function

`attendance_apply_batch` runs as `pm_attendance_def` in the same transaction and, for each inbox row in `device_seq` order:

0. Takes `SELECT ... FOR UPDATE` on the device row **once per batch, before the event loop and not per event**, so two concurrent batches of one device apply in turn, and only then reads `last_seq`.
1. Computes the batch skew (`sentAtDeviceTime - received_at`) and sets `clock_skew` if it exceeds `max_skew_seconds`. An event whose `deviceTime` is later than the batch's `sentAtDeviceTime` is flagged `TIME_AFTER_SEND`.
2. Detects a gap or reuse of `device_seq` against `last_seq`. A gap stores the event flagged `SEQ_GAP`. A reuse of a sequence number with a **different payload hash** is handled **per event**: that event gets the result `rejected` with the reason `SEQUENCE_REUSED`, the inbox row first stored under that number is unchanged, and `attendance_ingest.sequence_reused` is audited in the same transaction. The rejected scan is pay evidence, so it is kept in `attendance_ingest_rejected` (device, sequence, keyed payload hash, rejection code, worker reference, device time as sent, direction, verification method, list state, received at), as is a scan refused for a time that cannot be stored (`DEVICE_TIME_UNREPRESENTABLE`). One row per distinct payload, so a retry adds nothing; at most 10000 rows per device, and the device view shows the count (`rejectedScans`). A scan beyond that bound is counted (`pm.attendance.rejected_scans.not_kept`) and logged; a retry of a kept one is not. The table has the class (WSH), grants and row security of the inbox, and is append-only. The batch is not rolled back, and the response is `200` with one result per event. `SEQUENCE_REUSED` is a per-event reason and not an HTTP error. A failure of the whole body's schema after a valid signature is `400 VALIDATION_FAILED` (`docs/api/conventions.md` §6), with nothing stored.
3. Resolves the worker from the handle or from `attendance_device_worker_map`, and the employer from the worker's active `project_person` row. An unresolved reference is unverified with `WORKER_UNMAPPED`. A resolved worker with no active deployment is unverified with `WORKER_NOT_DEPLOYED`.
4. Derives `assurance` (A4).
5. Sets `verification`: `unverified` with the first matching reason from `LIST_STALE` (the device reported a list older than `auth_list_max_age_minutes`, or an unknown age), `LATE_FROM_REVOKED_DEVICE`, `CLOCK_SKEW`, `TIME_AFTER_SEND`, `SEQ_GAP`, `VELOCITY_FLAG`, `EMPLOYER_INACTIVE` (the inbox row's `employer_inactive`: the device's employer had no active participation; the main contractor reviews it), or a pending co-sign. Otherwise `verified`. The skew, time and velocity flags never reject an event.
6. Marks `debounced` against the worker's previous same-direction event inside `debounce_seconds`, as a best-effort hint. The views do not rely on it.
7. On sync after a stale list, attaches `verification_hint` (`would_pass` or `would_fail:<reason>`) from the worker's `person_site_status` as of the event time. The event stays unverified until a person decides (D4). Nothing is auto-promoted.
8. Inserts the event, calls the grant function with the `attendance_ingest` source for the two grantees, writes the audit event, and refreshes `attendance_headcount` for the employer and the pool (never writing a pooled row below the threshold).

Every event is accepted, rejected with a stated reason in its own result, or stored with a reason. **No event is dropped silently.** A duplicate returns the stored result.

## 5. Adapters and imports

**Release (L-055).** R1 builds the generic push contract and the CSV import. The adapter port, pull mode (section 5.3) and any vendor adapter are designed here for later releases and are not built in R1.

### 5.1 The port

```ts
// apps/api/src/modules/attendance/adapters/attendance-device-adapter.port.ts
export interface NormalisedAttendanceEvent {
  readonly deviceId: string;
  readonly deviceSeq: bigint;
  readonly workerRef: string; // platform handle, or the terminal's own person id
  readonly deviceTime: string; // ISO 8601 UTC
  readonly direction: 'in' | 'out';
  readonly verificationMethod: 'device_verified' | 'card' | 'qr' | 'manual';
  readonly confidence?: number; // 0..1, optional
  readonly listState?: 'fresh' | 'stale'; // managed devices only (D4)
}

export interface AttendanceDeviceAdapter {
  readonly key: string; // 'generic-push', 'csv', 'pull:<vendor>'
  // Turns a vendor payload into normalised events. Pure: no I/O, no table access.
  normalise(payload: unknown, device: RegisteredDevice): readonly NormalisedAttendanceEvent[];
}
```

`normalise` is pure. The `AttendanceIngest` service owns credentials, idempotency, skew, assurance and writes. An adapter has no way to set `verification`, `assurance` or a flag. A contract test per adapter feeds it a recorded vendor payload and asserts the normalised events.

### 5.2 Push mode

The generic push protocol is the ingest route of section 4 with the HMAC tier. It is documented as a public contract (`docs/api/attendance-push.md`, written in slice 5): the batch shape, the MAC input, the response codes and a worked example for a terminal or gateway integrator. A brand-specific adapter for a client's terminal is a small `normalise` function behind the same route.

### 5.3 Pull mode

A registered job role `pm_attendance_pull` runs a job per active `vendor_pull` device, every minute by default (`attendance.pull_interval_seconds`, product default). It calls the gateway or vendor API with the stored connection secret, passes the vendor cursor, normalises the records, and submits them to `AttendanceIngest` as `source = adapter_pull`. The cursor is stored with the device. A failed pull never loses a record: the cursor moves only after a successful apply. A device with no successful pull for `heartbeat_missed_minutes` raises `device.heartbeat_missed`.

### 5.4 CSV import

`POST /attendance/imports` takes `text/csv` (at most 2 MB) and a `columnMappingId` for a device. The mapping names the columns for the terminal's person id, record number (used as `device_seq`), time, direction and optional confidence, with a time zone and a date format. The route validates every row before storing any (`422 IMPORT_MAPPING_INVALID` **(new)** with `params.row`), refuses a file whose hash was imported for the device (`422 IMPORT_DUPLICATE_FILE` **(new)**), and creates an `attendance_imports` row `pending_cosign` with events `unverified` (`IMPORT_PENDING_COSIGN`). A different user holding `attendance_event:approve` co-signs the batch (`POST /attendance/imports/{id}/cosign`), and the definer marks the events `verified` with `assurance = vendor_asserted`. The importer can never co-sign (`403 FORBIDDEN`). A rejected batch rejects all its events.

## 6. The review queue

The queue is `attendance_review_queue_view`: events whose effective state is `unverified`, grouped by reason, oldest first, with the `verification_hint`. A reviewer holds `attendance_review:decide` (R-52). That is the timekeeper, the security supervisor and the contractor's project manager, each for the own organisation. No consultant or developer role may hold it.

- Nobody decides on an event of their own: the decide operation refuses when the event's worker is the reviewer. The catalogue cannot express this, so the review slice enforces it and tests it.

- A decision on `LATE_FROM_REVOKED_DEVICE` needs a security supervisor who is not the device's enroller.
- A bulk decision is allowed only for `LIST_STALE` events whose hint is `would_pass` (R-52).
- An item ages on a 3 working day SLA (product default) and then escalates through the ADR-0015 planner. The queue publishes a My Work item through E-03.
- Each decision writes `attendance.review_decided` and an `attendance_event_decisions` row with its two grants. Confirming a `CLOCK_SKEW` event keeps its device time.
- Unverified events never feed headcounts, the on-site count, the accounted-for muster or manpower until confirmed (AD-10). They do appear by name in the muster list "possibly on site, not confirmed" for the device owner and the employer.

## 7. API

### 7.1 Conventions

Base path `/v1/projects/{projectId}` for every staff route (R5). The two device routes, `POST /v1/attendance-ingest` and `POST /v1/attendance-quarantine-ingest`, sit outside it: a device authenticates as itself, and its tenant and project come from the key id and are confirmed against the device record, so R5 does not apply to them. `camelCase` JSON, RFC 9457 Problem Details with `code` and `requestId`, contracts in `packages/contracts` with `defineRoute`. A path id that is missing or hidden is `404 NOT_FOUND`. A body id is `422 REFERENCE_INVALID`. Edits need `If-Match` (R2). Staff routes honour `Idempotency-Key` (R6). Device routes use the inbox key. Lists are cursor-paged. A device response never carries a worker name outside the authorisation list.

### 7.2 Device-facing routes

Paths omit the prefix. The caller is a device credential, not a user.

| Method and path                                              | Credential               | Success                                                                                                                                                  | Problem codes                                                                              |
| ------------------------------------------------------------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `POST /attendance/enrol`                                     | One-time code            | 201 with the device id and state `pending`                                                                                                               | `ENROLMENT_CODE_INVALID`, `VALIDATION_FAILED`, `RATE_LIMITED`                              |
| `POST /v1/attendance-ingest` (outside the project base path) | Device signature or HMAC | 200 with one result per event (`accepted`, `duplicate`, `unverified` with its reason, or `rejected` with `SEQUENCE_REUSED` or `EVENT_SIGNATURE_INVALID`) | `VALIDATION_FAILED` (whole body), `DEVICE_REVOKED`, `RATE_LIMITED`, generic `UNAUTHORIZED` |
| `POST /attendance/quarantine-ingest`                         | A revoked or lost device | 200 with every event stored `unverified`, reason `LATE_FROM_REVOKED_DEVICE`                                                                              | `VALIDATION_FAILED`, `RATE_LIMITED`, generic `UNAUTHORIZED`                                |
| `POST /attendance/heartbeat`                                 | Device                   | 200 with `serverTime`, device state and `settingsVersion`                                                                                                | `DEVICE_REVOKED`, generic `UNAUTHORIZED`                                                   |
| `GET /attendance/devices/{deviceId}/authorisation-list`      | Device                   | 200 with the list of section 8.4. `Cache-Control: no-store`                                                                                              | `NOT_FOUND`, `DEVICE_REVOKED`                                                              |
| `GET /attendance/devices/{deviceId}/open-sessions`           | Device                   | 200 with the open toolbox-talk and induction sessions at the device's location                                                                           | `NOT_FOUND`, `DEVICE_REVOKED`                                                              |
| `POST /attendance/devices/{deviceId}/rotate-key`             | Device (old key)         | 200                                                                                                                                                      | `SIGNATURE_INVALID` via generic `UNAUTHORIZED`                                             |

The ingest body is `{ batchId, sentAtDeviceTime, events: [NormalisedEvent...] }` with at most 200 events and 16 KB per event. The schema is strict: an unknown key is `400 VALIDATION_FAILED`.

### 7.3 Staff routes

| Method and path                                                                                                                                                                                                        | Permission                                           | Success                                                       | Problem codes                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /attendance/devices`, `GET /attendance/devices/{deviceId}`                                                                                                                                                        | `attendance_device:view`                             | 200                                                           | `NOT_FOUND`                                                                                                                                                                   |
| `POST /attendance/devices`                                                                                                                                                                                             | `attendance_device:manage`                           | 201 with the one-time code                                    | `REFERENCE_INVALID`, `VALIDATION_FAILED`, `DEVICE_KIND_UNSUPPORTED` **(new)**                                                                                                 |
| `PATCH /attendance/devices/{deviceId}`                                                                                                                                                                                 | `attendance_device:manage`                           | 200 (name, location only while `pending`)                     | `STALE_VERSION`, `DEVICE_STATE_INVALID` **(new)**                                                                                                                             |
| `POST /attendance/devices/{deviceId}/enrolment-code`                                                                                                                                                                   | `attendance_device:manage`                           | 200 with a fresh code                                         | `DEVICE_STATE_INVALID`                                                                                                                                                        |
| `POST /attendance/devices/{deviceId}/approve`                                                                                                                                                                          | `attendance_device:approve`                          | 200 `active`                                                  | `FORBIDDEN` (enroller), `DEVICE_NOT_ENROLLED`, `DEVICE_STATE_INVALID`                                                                                                         |
| `POST /attendance/devices/{deviceId}/resume` (`suspended` to `active`; `If-Match` and `Idempotency-Key`; employer active; not by the person who suspended it; never after a suspension as lost, stolen or compromised) | `attendance_device:approve`                          | 200                                                           | `DEVICE_STATE_INVALID`, `SEGREGATION_OF_DUTIES`, `STALE_VERSION`                                                                                                              |
| `POST /attendance/devices/{deviceId}/revoke`, `.../report-lost`                                                                                                                                                        | `attendance_device:manage`                           | 200                                                           | `DEVICE_STATE_INVALID`, `STALE_VERSION`                                                                                                                                       |
| `GET`, `PUT /attendance/devices/{deviceId}/worker-map`                                                                                                                                                                 | `attendance_device:view`, `attendance_device:manage` | 200                                                           | `REFERENCE_INVALID`, `VALIDATION_FAILED`                                                                                                                                      |
| `GET`, `PUT /attendance/settings`                                                                                                                                                                                      | `attendance_device:view`, `attendance_device:manage` | 200                                                           | `STALE_VERSION`, `VALIDATION_FAILED` (a threshold below 5)                                                                                                                    |
| `GET /attendance/events`                                                                                                                                                                                               | `attendance_event:view`                              | 200 page of named events the caller's organisation is granted | `VALIDATION_FAILED`                                                                                                                                                           |
| `GET /attendance/presence`                                                                                                                                                                                             | `attendance_event:view`                              | 200 live on-site list (section 9.1)                           |                                                                                                                                                                               |
| `GET /attendance/muster`                                                                                                                                                                                               | `attendance_event:view`                              | 200 muster list (section 9.2)                                 |                                                                                                                                                                               |
| `GET /attendance/late`, `GET /attendance/absent`                                                                                                                                                                       | `attendance_event:view`                              | 200 (section 9.3)                                             |                                                                                                                                                                               |
| `GET /attendance/headcount`                                                                                                                                                                                            | `attendance_headcount:view` **(requested)**          | 200 per-employer counts with the threshold rule               |                                                                                                                                                                               |
| `GET /attendance/manpower`                                                                                                                                                                                             | `attendance_event:view`                              | 200 headcount by trade for a date (section 9.5)               | `VALIDATION_FAILED`                                                                                                                                                           |
| `GET /attendance/review-queue`                                                                                                                                                                                         | `attendance_review:view`                             | 200                                                           |                                                                                                                                                                               |
| `POST /attendance/review-queue/decisions`                                                                                                                                                                              | `attendance_review:decide`                           | 200 with the decisions                                        | `FORBIDDEN` (the supervisor rule), `ATTENDANCE_BULK_NOT_ALLOWED` **(new)**, `REFERENCE_INVALID`                                                                               |
| `POST /attendance/events`                                                                                                                                                                                              | `attendance_event:create`                            | 201 a manual event, `unverified` until co-signed              | `REFERENCE_INVALID`, `VALIDATION_FAILED` (also a time ahead of the server, 422), `FORBIDDEN`                                                                                  |
| `POST /attendance/events/{eventId}/cosign`                                                                                                                                                                             | `attendance_event:approve`                           | 200                                                           | `FORBIDDEN` (creator, or a device's event), `NOT_FOUND`, `CONFLICT` (decided, or the corrected event has a confirmed correction), `VALIDATION_FAILED` (422, not a hand entry) |
| `POST /attendance/imports`                                                                                                                                                                                             | `attendance_event:create`                            | 201 `pending_cosign`                                          | `IMPORT_MAPPING_INVALID`, `IMPORT_DUPLICATE_FILE`, `VALIDATION_FAILED`                                                                                                        |
| `POST /attendance/imports/{importId}/cosign`, `.../reject`                                                                                                                                                             | `attendance_event:approve`                           | 200                                                           | `FORBIDDEN` (uploader), `NOT_FOUND`                                                                                                                                           |
| `POST /attendance/muster/export`                                                                                                                                                                                       | `attendance_event:view`                              | 202 with a document job (ADR-0017)                            | `RATE_LIMITED`                                                                                                                                                                |

### 7.4 Error codes

All new codes use the `SCREAMING_SNAKE_CASE` form and each has one owner, this module (`docs/api/conventions.md` §6.3): `ENROLMENT_CODE_INVALID` (422), `DEVICE_NOT_ENROLLED` (422), `DEVICE_STATE_INVALID` (422), `DEVICE_KIND_UNSUPPORTED` (422), `DEVICE_REVOKED` (403), `IMPORT_MAPPING_INVALID` (422), `IMPORT_DUPLICATE_FILE` (422), `ATTENDANCE_BULK_NOT_ALLOWED` (422). None is a 409. `SEQUENCE_REUSED`, `EVENT_SIGNATURE_INVALID` and the unverified reasons are per-event result reasons, not HTTP errors.

## 8. The R1 kiosk: an installable web route

### 8.1 Route and install

The kiosk is the web route `/kiosk` of `apps/web`. It is a progressive web app with a manifest (`display: fullscreen`) and a service worker that caches the application shell only, never an API response, a list or a queue. The tablet is locked to it by the operating system (Android screen pinning, or iPad Guided Access), described in the site runbook. A browser tab that is not enrolled shows only the enrolment screen. The route needs no login in `unattended` mode. In `attended` mode a staff member signs in on the device first (section 8.2).

### 8.2 Screens

| Screen   | Behaviour                                                                                                                                                                                                                                                                                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enrol    | Enter the one-time code. The key pair is generated here (non-extractable). Shows `pending` until a second person approves                                                                                                                                                                                |
| Scan     | The camera reads the gate-card QR (D2). A worker can never be looked up by typing a name or number (R-57). Each scan makes one event                                                                                                                                                                     |
| Result   | A masked form: short display name, trade, employer, a pass or fail verdict in colour **and** an icon, and for a failure the document type, for example "visa expired". Never an ID number, date, document image, wage or phone. Clears after 5 seconds (product default). No photo in R1 (question AQ-3) |
| Sessions | The open toolbox-talk and induction sessions of this device's location. A signature is accepted only while the session is open, at this location, for a worker deployed on the project (spec 04 R-32)                                                                                                    |
| Status   | The buffer count, the list age, a stale-list warning and a clear message when the buffer is full. The device refuses a scan with a visible message and never drops an event                                                                                                                              |

In `attended` mode every scan shows the name, trade and employer to the signed-in staff member, who taps **Confirm**. The event then carries `assurance = attended_qr`. Without a photo this is a weaker check than ADR-0010 D3 describes, and the registry says so (question AQ-3).

### 8.3 Local storage

IndexedDB holds four stores: `keys` (the non-extractable ECDSA P-256 pair, and a non-extractable AES-GCM key for the cache), `queue` (signed events, in capture order), `list` (the encrypted authorisation list and its metadata) and `counter` (the `device_seq`). The device stores only SHA-256 hashes of card tokens mapped to worker handles, never a raw token (D2). Each event is signed at capture over device id, `device_seq`, handle, direction, `device_time`, method and `listState`, so an event stays provable after a long offline spell.

The sequence counter is written in the same IndexedDB transaction as the queued event. A heartbeat returns the server's `lastSeq`, and the kiosk raises its counter to at least that value, so a cleared browser store cannot restart a sequence. A device whose store was cleared and that cannot recover its key must re-enrol.

### 8.4 The authorisation list

`GET /attendance/devices/{deviceId}/authorisation-list` is the one scoped read a device credential has (ST-12). The job role `pm_attendance_authlist` builds it from the active `project_person` rows of the project and their `person_site_status` and induction state, through a policy `TO pm_attendance_authlist` with the tenant and project predicate. Per worker the list holds:

| Field                                  | Notes                                                                                                                                                                            |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workerHandle`                         | Opaque: `HMAC-SHA256(per-project key, worker id)`, 16 bytes, base64url. Never an Emirates ID, passport number or worker id                                                       |
| `verdict`                              | `pass`, `caution` or `fail`, from the status (`cleared`, `conditional`, `blocked`). A `caution` or `fail` carries a `reasonType` (a document type label), never a date or number |
| `displayName`, `trade`, `employerName` | Short display strings. No photo in R1                                                                                                                                            |

The response carries `issuedAt` and a `listVersion`, and a row in `attendance_auth_list_issues` records the issue (counts only). The kiosk encrypts the list under its AES-GCM key. **Staleness** is the monotonic time since receipt (`performance.now()` from the receipt within one page lifetime). After a page reload or a reboot the age is unknown and counts as stale until the next sync (R-5). When the age exceeds `auth_list_max_age_minutes` the screen warns, and every event is stored with `listState = stale`, which the server turns into `unverified` with `LIST_STALE`. Whether a physical gate admits or denies on a stale list is a site policy outside this design (ADR-0010 D4).

### 8.5 Upload and replay

The kiosk uploads when online, oldest first, in batches of at most 200, each batch signed (RFC 9421) with `sentAtDeviceTime`. It deletes from the queue only events the server answered `accepted`, `duplicate` or `unverified`, never on a network error. On `DEVICE_REVOKED` it switches the remaining queue to `quarantine-ingest`. A `429` is retried with the `Retry-After` delay and jitter. The queue cap is `event_buffer_cap`.

## 9. Presence, muster, late, absent and manpower

All views are computed on read from effective-verified events (AD-9, AD-10). The **effective time** of an event is its `device_time`. The effective status of an event is its own `verification`, overridden by its latest decision. Debounce is computed on read where a view needs it, and presence never depends on the stored `debounced` column.

### 9.1 Live on-site list

`GET /attendance/presence`. A worker is **on site** when the last effective-verified event inside the lookback is `in`. The lookback is `max_shift_hours` (default 16, the longest allowed shift), and there is **no calendar-day bound**, so a night shift that crosses midnight stays on the list. The Asia/Dubai day is used only for late, absent and manpower. The list shows worker display name, trade, employer, gate, time in and an assurance badge. Visibility is the grant: the device owner sees every worker its devices recorded, and an employer sees its own workers. No other party gets this route's rows (RLS returns none).

An unverified event never makes a worker "on site" and never adds to a count. It is shown in the list **"possibly on site, not confirmed"** (see 9.2), and in a pending-review count by reason.

```sql
-- sketch: the last verified event per worker inside the lookback, as the caller sees it (GRT policy applies)
SELECT DISTINCT ON (worker_id) worker_id, direction, device_time, device_id, assurance
  FROM attendance_event_state_view
 WHERE tenant_id = $1 AND project_id = $2
   AND effective_status = 'verified'
   AND device_time >= now() - make_interval(hours => $3)
 ORDER BY worker_id, device_time DESC;
```

### 9.2 Muster list

`GET /attendance/muster`. The muster has three lists, all for the lookback of 9.1:

1. **Accounted for:** on-site workers whose last event has `assurance` in (`device_verified`, `attended_qr`). Only this list is counted.
2. **Present, low assurance, not counted:** workers whose last event is `unattended_qr` or `vendor_asserted`, because a card or a QR proves possession, not identity (D3, R-56).
3. **Possibly on site, not confirmed:** a named list of workers whose last event inside the lookback is an **unverified `in`** that no decision has resolved, for example a scan stored offline, from a stale list, from a skewed clock or from a revoked device. It shows name, trade, employer and the reason. It is visible **only to the device owner and the employer**, it never adds to the accounted-for count, and it is exempt from the hiding of unverified events in AD-10, because an evacuation list that omits a worker who may be on site is unsafe.

The muster groups by employer so a supervisor can call each company. `POST /attendance/muster/export` makes a PDF through an ADR-0017 document job. The gate console can hold a snapshot for a power cut (question AQ-2).

### 9.3 Late and absent

Late and absent are measured against `attendance_settings` and the working-day calendar of spec 01 (the calendar is rule-pack data, not code).

- **Late:** the worker's first effective-verified `in` of the day is later than `shift_start_local + late_grace_minutes`.
- **Absent:** the worker is `active` on `project_person` for the day, the day is a working day, and there is no effective-verified `in` by `shift_start_local + absent_after_minutes`. Leave and rest-day status arrive with attendance days in R3, so R1 shows "no event", not a reason.

An employer sees its own workers. The device owner sees every worker deployed on the project, because it runs the gate. Both views are built by a definer function that applies this rule, since an absent worker has no event row to grant. The thresholds are product defaults, not legal values.

### 9.4 Headcount for every other party

`GET /attendance/headcount` reads `attendance_headcount` (section 2.6). A consultant, the developer or another contractor sees "on site now" and "present today" per employer with at least the threshold of people, and one pooled "other employers" row if the pool holds at least the threshold. A viewer who is neither the device owner nor the employer reads no named event at all.

### 9.5 Manpower for the daily log

The port `AttendanceManpower.get(projectId, date, reportingOrgId)` returns, per trade, the count of distinct workers of the reporting organisation with an effective-verified `in` on that date. The daily-log editor (design 03) calls it and pre-fills `dsr_manpower_lines` with `source = attendance_derived`. The reporting organisation can override a figure, and the override is flagged. A main contractor that owns the gate can request each subcontractor's counts separately, because it is the device owner. Hours need first-in and last-out per day, which is the R3 attendance day, so R1 reports headcount only, as design 03 does today.

### 9.6 Dashboards and reports

Inputs to the dashboards design: "on site now" and "present today" (headcount rows, so safe for every party), "late today" and "absent today" (own organisation or device owner), "review queue depth" (device owner), and "devices offline" (registry, every party). Reports: the muster PDF, and the weekly extract for the meeting agenda through port P-06 (counts only, filtered to what the viewer may see).

### 9.7 As built in M10-3a

These decisions replace the text above where they differ.

| Subject                     | Decision                                                                                                                                           | Reason                                                                                |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Late and absent             | Each company sees its own held workers only. The device owner does not get every worker (9.3).                                                     | A name goes only to the company that holds the worker (named-people privacy).         |
| Absent                      | No confirmed arrival so far that day, once the cutoff has passed. Someone who arrives later moves to late.                                         | An absent list that keeps a person who is on site sends people looking for nobody.    |
| Settings                    | Product defaults in code (`DAY_RULES`); the `attendance_settings` table and route are not built.                                                   | Release 1 has one shift a project.                                                    |
| Corrections at another gate | The gate company applies the holder's confirmed correction through `attendance_superseded()`, which returns direction and time only.               | A correction is granted to the holder, and a muster must not show what was put right. |
| Swipes dated ahead          | A confirmed one more than 5 minutes ahead is ignored; a waiting arrival stays. They are read under their own limit.                                | A device with a wrong clock must not hide real people.                                |
| Headcount (9.4)             | Computed on read, not from a projection table. Numbers of other companies are `null` when they may not be shown. The caller's own counts are live. | RULINGS §27.                                                                          |
| Muster export               | Not built; it waits for P-DOC2.                                                                                                                    |                                                                                       |

### 9.8 Heartbeat, as built in M10-7a (first part)

`POST /v1/attendance-heartbeat`, signed like a batch, with `{ sentAtDeviceTime, pendingEvents }`.
It answers `{ serverTime, lastSeq, upToDate }`. These decisions replace section 7.2 where they differ.

| Subject    | Decision                                                                                                                      | Reason                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Silence    | A heartbeat moves `last_received_at` only when the device holds no unsent event.                                              | Queued swipes mean the muster may miss people, however alive the device is.                                                                                              |
| Freshness  | The signed timestamp must be within five minutes of the server's clock, whatever the skew setting; otherwise the generic 401. | A heartbeat is never buffered, so an old one is a replayed capture that would make a dead gate look alive. A gate with a wrong clock stays silent until it is set right. |
| Repeats    | A heartbeat sent again is answered from memory, and the time stored is never later than the signed one.                       | A capture must not keep a dead gate alive, on this API process or another.                                                                                               |
| Budget     | Six a minute for a gate, apart from the limit on its swipes; old and repeated ones spend none of it.                          | A captured request must not stop a gate's uploads.                                                                                                                       |
| Path       | Beside the two ingest routes, outside the project base path.                                                                  | The key id names the tenant and project.                                                                                                                                 |
| Credential | The HMAC tier only.                                                                                                           | The kiosk's key, its enrolment, its list and its screens are not built: there are no gate cards to read yet.                                                             |

## 10. Audit, metrics, notifications and logs

### 10.1 Audit events

One vocabulary from ADR-0010 D5, written to `audit_event` with identifiers and hashes only: `device.enrol_requested`, `device.enrol_approved`, `device.activated`, `device.key_rotated`, `device.secret_rotated`, `device.revoked`, `device.lost_reported`, `device.wipe_acked`, `device.auth_failed` (sampled over a rate), `device.heartbeat_missed`, `device.heartbeat_recovered`, `attendance.event_accepted`, `attendance.event_unverified`, `attendance.event_rejected`, `attendance.entry_typed`, `attendance.review_decided`, `attendance.import_created`, `attendance.import_cosigned`, `kiosk.tbt_signed`, `kiosk.induction_signed`, `kiosk.lookup_denied`. Every entry carries `request_id`, `tenant_id`, `project_id`, `actor_kind` (`user`, `device`, `adapter`, `worker_via_device`), `device_id`, an opaque `worker_ref` (never a name), `outcome`, `reason_code`, `server_ts` and `device_ts`. A refused separation-of-duties check is audited with both user ids.

### 10.2 Metrics with explicit attribute keys (ADR-0018)

Every key is listed here and nowhere else may a new one appear. There is no device id, tenant id, worker id or employer id attribute (cardinality, ADR-0018 O5).

| Metric                             | Type               | Attributes (closed lists)                                                                                                                                                          |
| ---------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pm.attendance.ingest.events`      | counter            | `pm.attendance.outcome` (`accepted`, `duplicate`, `unverified`, `rejected`), `pm.attendance.reason` (the reason codes of section 2.5 and `none`), `pm.attendance.credential_class` |
| `pm.attendance.ingest.batch.size`  | histogram          | `pm.attendance.credential_class`                                                                                                                                                   |
| `pm.attendance.ingest.duration`    | histogram, ms      | `pm.attendance.credential_class`                                                                                                                                                   |
| `pm.attendance.ingest.replay_lag`  | histogram, seconds | `pm.attendance.credential_class` (receive time minus device time)                                                                                                                  |
| `pm.attendance.skew`               | histogram, seconds | `pm.attendance.credential_class`                                                                                                                                                   |
| `pm.attendance.auth_failed`        | counter            | `pm.attendance.auth_reason` (`device_unknown`, `signature_invalid`, `replay_detected`, `device_revoked`)                                                                           |
| `pm.attendance.review.queue_depth` | gauge              | `pm.attendance.reason`                                                                                                                                                             |
| `pm.attendance.review.age`         | histogram, hours   | `pm.attendance.reason`                                                                                                                                                             |
| `pm.attendance.devices`            | gauge              | `pm.attendance.device_status`, `pm.attendance.credential_class`                                                                                                                    |
| `pm.attendance.devices.silent`     | gauge              | `pm.attendance.credential_class`                                                                                                                                                   |
| `pm.attendance.pull.records`       | counter            | `pm.attendance.outcome`                                                                                                                                                            |
| `pm.attendance.import.rows`        | counter            | `pm.attendance.outcome`                                                                                                                                                            |

Service levels (product defaults, not contracts): p95 ingest of a 200-event batch under 500 ms, and review-queue age over the 3 working day SLA raises an alert to the device owner.

### 10.3 Notifications

Through the ADR-0015 planner only: `attendance.review_overdue` (the reviewers), `device.heartbeat_missed` and `device.heartbeat_recovered` (the registry owner), `device.key_expiring` (30 days ahead), `attendance.import_pending_cosign` (holders of `attendance_event:approve`), `device.pending_approval` (holders of `attendance_device:approve`). A notification carries identifiers and counts, never a worker name.

### 10.4 Logs

Structured JSON with `requestId`, `tenantId`, `projectId`, `deviceId`, `batchId`, rule key and reason code. Never a worker name, a card token, a signature, a secret or an enrolment code (Std §5).

## 11. Retention, fitness registry and tests

### 11.1 Retention

- The inbox holds the signed canonical bytes for 90 days after the batch is applied (product default), then the retention job role `pm_attendance_retention` purges the payload and keeps the key, the hash and the status. An event row holds every field the inbox held, so nothing is lost.
- `attendance_ingest_rejected` holds the scans the platform refused (a reused sequence number with other content, or a time that cannot be stored): device, sequence, keyed payload hash, rejection code, worker reference, device time as sent, direction, verification method, list state and receive time. It is pay evidence and is kept like the events: nothing deletes it automatically before the retention slice.
- Events, decisions and their grants are kept until the tenant's retention rule for attendance applies. The platform ships no legal default (spec 06 §7.1). An empty rule keeps them. The retention job deletes events, decisions and grants together, never one without the others.
- The unit test for the trigger that blocks `UPDATE` and `DELETE` has one allowed path, the retention role, and a mutation test proves every other role is refused. Question AQ-1.

### 11.2 Fitness registry entries

| Entry                                                                                                                                      | Kind                  | Constraint                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `attendance_events`, `attendance_event_decisions`                                                                                          | GRT tables            | Restrictive policy with the grant semi-join. `pm_app` holds `SELECT` only                                                                  |
| `attendance_headcount`, `attendance_devices`, `attendance_settings`, `attendance_auth_list_issues`                                         | WSH tables            | No named-worker column. No column of a banned name                                                                                         |
| `attendance_device_worker_map`, `attendance_imports`                                                                                       | PRV tables            | Restrictive policy on `app.party_org_id`                                                                                                   |
| `device_credentials`, `attendance_inbox`                                                                                                   | TEN, restricted       | A policy `TO pm_ingest` and `TO pm_attendance_def` only. `pm_app` holds no grant                                                           |
| `attendance_apply_batch`, `attendance_activate_device`, `attendance_revoke_device`, `attendance_decide_events`, `attendance_cosign_import` | Definer functions     | Pinned `search_path`. `EXECUTE` revoked from `PUBLIC`. No tenant argument. A dedicated `NOLOGIN` owner                                     |
| The `attendance_ingest` grant source                                                                                                       | Grant function source | Writes exactly the device-owner and employer grantees of an attendance event or decision. Mutation test AM-17                              |
| `pm_attendance_pull`, `pm_attendance_authlist`, `pm_attendance_retention`, `pm_attendance_demo`                                            | Registered job roles  | Each has mutation tests. `pm_attendance_demo` is created by the demo seed only, and the production validator refuses to start if it exists |
| Ingest schemas, adapters and attendance tables                                                                                             | Banned-name scan      | No field or column named like a template, image, embedding, fingerprint, face, iris, wage, rate or amount                                  |

### 11.3 Mutation tests

Each test removes or weakens one control and must make a named test fail.

| ID    | Mutation                                                                           | Test that must fail                                           |
| ----- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| AM-1  | Drop the employer grant                                                            | The employer cannot read its own worker's events              |
| AM-2  | Drop the device-owner grant                                                        | The gate operator cannot read the events its devices recorded |
| AM-3  | Grant a third organisation                                                         | A consultant reads a named event                              |
| AM-4  | Remove the threshold in the headcount refresh                                      | An employer with 3 people appears as a row                    |
| AM-5  | Drop the pool minimum                                                              | A pooled row with 2 people appears                            |
| AM-6  | Let the enroller approve                                                           | Self-approval succeeds                                        |
| AM-7  | Skip the signature check on the quarantine route                                   | An unsigned batch is stored                                   |
| AM-8  | Make revocation use a stale cache longer than 30 seconds                           | A revoked device writes a verified event at 70 seconds        |
| AM-9  | Remove the unique key on (`device_id`, `device_seq`)                               | A replay doubles an event                                     |
| AM-10 | Rewrite `device_time` on skew                                                      | The stored time differs from the sent time                    |
| AM-11 | Count an unverified event in a headcount                                           | The on-site count rises with a pending event                  |
| AM-12 | Count `unattended_qr` in the muster                                                | A card-only worker is "accounted for"                         |
| AM-13 | Allow `UPDATE` on `attendance_events` for `pm_app`                                 | A direct update succeeds                                      |
| AM-14 | Add a `template` column                                                            | The banned-name scan fails the build                          |
| AM-15 | Start the simulator outside the demo profile, or leave the demo role in production | Startup fails, and the production validator fails             |
| AM-16 | Let a CSV import co-sign by its uploader                                           | The batch counts without a second person                      |
| AM-17 | Let the `attendance_ingest` grant source name a third organisation                 | The grant function refuses it                                 |
| AM-18 | Hide an unverified offline `in` from the muster list                               | The "possibly on site, not confirmed" test fails              |
| AM-19 | Reject a batch on a clock skew of 12 minutes                                       | The skewed kiosk cannot upload                                |
| AM-20 | Roll the whole batch back on a reused sequence number                              | The other events of the batch are lost                        |
| AM-21 | Write a pooled headcount row with fewer people than the threshold                  | A pooled row with 2 people appears                            |

### 11.4 Test lists

- **Unit:** the assurance derivation table; skew computation for live and replayed batches; debounce; velocity; the threshold and pool fold; effective time and effective state; the canonical event payload and signature; the RFC 9421 base string; the HMAC input; the CSV mapping and the time-zone parsing; the sequence-gap rule; the HMAC input including the body digest; a body altered after signing fails the MAC; the constant-time compare; event signature verification and the stored signature hash; an event with `deviceTime` after `sentAtDeviceTime`.
- **Integration** (Testcontainers, CI only): tenant and party isolation for all six policies; a night-shift worker who punches in at 22:00 stays on site at 02:00 (the lookback, no calendar bound); an offline `in` appears in "possibly on site, not confirmed" for the device owner and the employer, never for a consultant, and never in a count; a batch with a reused sequence number returns 200 with one rejected result and every other event stored; a kiosk 12 minutes fast uploads and its events are flagged; the apply function end to end; revocation timing; quarantine; grants written and removed with a participant; the retention path; cross-tenant device credential attempts; a 200-event batch under load.
- **Contract:** each adapter against a recorded payload; the ingest and every staff route against the OpenAPI document; problem codes.
- **End to end** (Playwright): enrol a kiosk with two users, scan, go offline, scan twelve, reconnect, see replay with no duplicates; muster view; the consultant sees headcounts and no names.
- **Accessibility and field:** the kiosk at 200% zoom, with a screen reader on the result screen, with large touch targets and sunlight contrast (spec 04 §8).

## 12. Slice plan

Each slice is one PR with its migration, code and tests, and leaves the build green. A slice does not start before the previous slice's migration is on main (RULINGS §7).

| Slice           | Delivers                                                                                                                                                                                                                         | Tests                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1 (running now) | `attendance_devices`, `device_credentials`, enrolment, two-person activation, the verifier, `attendance_inbox`, `POST /attendance/enrol`, `POST /v1/attendance-ingest` for the HMAC and signature tiers, rotation and revocation | Replay, skew, revoked device, tenant derivation, AM-6, AM-7, AM-8                  |
| 2               | `attendance_events`, `attendance_event_decisions`, `attendance_headcount`, the apply, review and grant functions, idempotency, skew and velocity flags, the review queue and its routes, manual events and co-sign               | AM-1 to AM-5, AM-9 to AM-13                                                        |
| 3               | The kiosk route, IndexedDB queue, WebCrypto keys, the authorisation list job, `listState`, open sessions for toolbox talks                                                                                                       | Offline and replay end to end, staleness, buffer-full refusal, no lookup by typing |
| 4               | Presence, muster, late, absent, headcount and manpower routes, the `AttendanceManpower.get` port, the muster export job                                                                                                          | AM-11, AM-12, the threshold and pool tests, manpower into the daily log            |
| 5               | The generic push contract and document, the CSV import and mapping, the vendor worker map (no adapter port or pull mode in R1, L-055)                                                                                            | AM-16                                                                              |
| 6               | The demo simulator, the seed additions and the demo story (section 13)                                                                                                                                                           | AM-15, a scripted demo run asserted end to end                                     |
| 7               | The web screens: registry, enrolment approval, review queue, live list, muster, late and absent, headcount tiles                                                                                                                 | Accessibility and Playwright flows                                                 |

### 12.1 What goes beyond ADR-0010 as slice 1 builds it (Δ)

The code worker for slice 1 reads ADR-0010 as it stands. These are the shapes this design adds. None changes a name or meaning the ADR already fixes, and slice 1 should keep its shapes stable. Each is a small addition to reconcile at the slice 1 review.

| Δ   | Addition                                                                                                                                                                                                                                                                             | Where                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| 1   | `credential_class` gains `managed_web` and `vendor_pull`                                                                                                                                                                                                                             | `attendance_devices` (2.4) |
| 2   | `kind` gains `card_reader`                                                                                                                                                                                                                                                           | 2.4                        |
| 3   | `owner_org_id`, `mode`, `last_seq`, `is_simulated` on the registry row                                                                                                                                                                                                               | 2.4                        |
| 4   | The ingest batch carries `sentAtDeviceTime` and each event carries `deviceSeq` and `listState` (**new** to A4)                                                                                                                                                                       | 4, 5.1                     |
| 5   | The inbox is keyed on (`device_id`, `device_seq`), not on a request `Idempotency-Key`                                                                                                                                                                                                | 4.1                        |
| 6   | A separate `quarantine-ingest` route for revoked devices                                                                                                                                                                                                                             | 3.3, 7.2                   |
| 7   | The enrolment code hash and expiry live on `device_credentials`                                                                                                                                                                                                                      | 3.1                        |
| 8   | The tenant and project are in the device key id, `pmd1.<tenantId>.<projectId>.<deviceId>`, and the verifier looks the device up under RLS after the request context sets the tenant. No definer and no new global table                                                              | 4.1                        |
| 9   | The HMAC signing string is the prefix, key id, timestamp, nonce and the SHA-256 of the RFC 8785 canonical body (parsed once, I-JSON, integers within ±(2^53−1)), so the body is covered. Headers are `X-Device-Key-Id`, `X-Device-Timestamp`, `X-Device-Nonce`, `X-Device-Signature` | 4.1                        |
| 10  | No time-based rejection: a signature-valid batch is accepted with any `created`, and replay safety is the inbox key plus a payload hash                                                                                                                                              | 4.1                        |
| 11  | A reused sequence number is a per-event `rejected` result, not a batch error                                                                                                                                                                                                         | 4.2                        |
| 12  | `signature_sha256` and `key_id` on the event, and the reasons `TIME_AFTER_SEND` and `EVENT_SIGNATURE_INVALID`                                                                                                                                                                        | 2.5, 4.1                   |

### 12.2 Canonicalisation test vector

The device SDK and the server both run this vector in CI. The raw body is parsed once and canonicalised per RFC 8785 (members sorted, no whitespace, `\u00e9` becomes the UTF-8 character `é`, the integer `9007199254740991` is kept).

Raw body as sent:

```json
{
  "sentAtDeviceTime": "2026-12-07T08:00:05Z",
  "events": [
    {
      "workerRef": "w-\u00e9",
      "direction": "in",
      "deviceTime": "2026-12-07T08:00:00Z",
      "deviceSeq": 9007199254740991,
      "verificationMethod": "card"
    }
  ],
  "batchId": "b-0001"
}
```

Canonical form (one line):

```text
{"batchId":"b-0001","events":[{"deviceSeq":9007199254740991,"deviceTime":"2026-12-07T08:00:00Z","direction":"in","verificationMethod":"card","workerRef":"w-é"}],"sentAtDeviceTime":"2026-12-07T08:00:05Z"}
```

| Step                                                 | Value                                                                                                                                           |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| SHA-256 of the canonical UTF-8 bytes, lower-case hex | `6837e5ce9fea4ca82769a58e9d99fd45c1ad8683a4c77a97ccaf2b07efbf7608`                                                                              |
| Key id                                               | `pmd1.11111111-1111-4111-8111-111111111111.33333333-3333-4333-8333-333333333333.22222222-2222-4222-8222-222222222222` (tenant, project, device) |
| Timestamp, nonce                                     | `1796630400`, `AAAAAAAAAAAAAAAAAAAAAA`                                                                                                          |
| Secret (32 bytes)                                    | `00 01 02 ... 1f` (the bytes 0 to 31)                                                                                                           |
| `X-Device-Signature`                                 | `b0Dnbsh9A5LzaSnPM1jeDij5NEyQ9cJXIT1dtLdjPbA`                                                                                                   |

Negative vectors, each a generic 401 or a `VALIDATION_FAILED` as stated: a body with a duplicate member name (401), a lone surrogate (401), invalid UTF-8 (401) and `"deviceSeq": 9007199254740993` (401, because the strict parser refuses an unsafe integer before the MAC is checked); then `"deviceSeq": 1.5` (`VALIDATION_FAILED`) and an unknown property (`VALIDATION_FAILED`), both checked after the MAC.

## 13. The demo story

The simulator (A5) runs a scripted workday for the seeded project **Larkspur Heights Tower**, with the synthetic workers of `docs/design/demo-seed/06-provisional-organisation.yaml` (40 workers). It exists only under `DEPLOYMENT_PROFILE=demo`, posts through the real ingest route with synthetic device keys, and marks its devices `is_simulated`. The demo seed creates the job role `pm_attendance_demo`, and the production validator refuses to start if that role or an `is_simulated` row exists. The scenario loops every 20 minutes of wall time, so a prospect sees activity at any hour.

### 13.1 Seeded devices

| Device                    | Kind and class                     | Owner                          | Behaviour                                                                                                                                                                        |
| ------------------------- | ---------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main gate turnstile       | `turnstile`, `vendor_hmac`, push   | The main contractor (Ironbark) | Verifies workers by face on the device (`device_verified`). Goes quiet for 25 minutes in the script, buffers 40 punches, then replays them in order, including 3 it already sent |
| Service gate kiosk        | `kiosk`, `managed_web`, unattended | The main contractor            | Gate-card scans (`unattended_qr`). Its clock runs 12 minutes fast from the second loop, so its events appear in the review queue flagged `CLOCK_SKEW`                            |
| Camp-gate export terminal | `card_reader`, CSV only            | The MEP contractor (Palmcool)  | Not simulated live. One CSV import sits `pending_cosign` so the co-sign flow can be shown                                                                                        |

### 13.2 Script and what each persona sees

1. **Morning.** About 30 workers of ten employers punch in across both gates. One worker punches at both gates within the velocity window and gets `VELOCITY_FLAG`.
2. **The main contractor's security supervisor** sees the live on-site list, the muster list (face-verified workers accounted for, card-only workers in the low-assurance list), late workers after the grace period, and absent workers.
3. **The turnstile's replay** appears: events with old device times are accepted, three duplicates change nothing, and the replay lag metric moves.
4. **The skewed kiosk** shows 6 events in the review queue with `CLOCK_SKEW`. A reviewer confirms them and the headcount rises.
5. **The consultant and the developer** see headcounts only: Ironbark (10 deployed) and Palmcool (6 deployed) have their own rows, and the other eight employers (2 to 4 people each, 24 in total) fold into one "other employers" row. No name appears. The developer dashboard shows "on site now".
6. **The main contractor** narrows the events to one record-only subcontractor, which has no login (L-061).
7. **The daily site report** for the day shows manpower lines pre-filled from attendance, marked `attendance_derived`.
8. **A revoked device:** the supervisor revokes the service-gate kiosk, and a late upload lands in quarantine with `LATE_FROM_REVOKED_DEVICE`.

The seed additions are provisional (a file `11-provisional-attendance.yaml`, added in slice 6 and checked by `scripts/check_demo_seed.py`): the devices, the scenario script and the fixed random seed. The demo banner stays (L-041), and no biometric data, photo or real identifier exists anywhere in it.

## 14. Spec, catalogue and design changes, and requests

| Where                                        | Change                                                                                                                                                                                                                                                                                                                                                                      | Status                                                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Spec 06, spec 04                             | Release moves and rules R-59 to R-62, citing ADR-0010 Amendment 1                                                                                                                                                                                                                                                                                                           | Done in this PR                                                                                                                          |
| ADR-0010                                     | Amendment 1 appended                                                                                                                                                                                                                                                                                                                                                        | Done in this PR                                                                                                                          |
| `docs/product/r1-scope-signoff.md`           | Item 36 row                                                                                                                                                                                                                                                                                                                                                                 | Done in this PR                                                                                                                          |
| Spec 01 §3.3 catalogue                       | Add `attendance_headcount:view` **(requested)** for every project role. Grant `attendance_device:manage` to the contractor's security supervisor and HR, `attendance_device:approve` to a different role, `attendance_review:decide` to the timekeeper and the security supervisor (R-52), `attendance_event:view` to the device owner's security, timekeeper and HSE roles | Landed in P-CAT (catalogue PR, branch `claude/p3-permission-catalogue`). The device, event and review strings are R1 (RULINGS section 6) |
| Spec 01 §10 and §4.2                         | Credential classes `managed_web` and `vendor_pull` on the credential record                                                                                                                                                                                                                                                                                                 | Request                                                                                                                                  |
| `docs/product/INTEGRATION_MAP.md`            | Register the port `AttendanceManpower.get`, the events `attendance.event_recorded` and `attendance.device_status_changed` (thin, identifiers only), and the `AttendanceDeviceAdapter` port                                                                                                                                                                                  | Request                                                                                                                                  |
| `docs/api/conventions.md` §6.3               | Add the codes of section 7.4 with this module as owner                                                                                                                                                                                                                                                                                                                      | Request                                                                                                                                  |
| `docs/design/03-meetings-and-daily-logs.md`  | `dsr_manpower_lines.source = attendance_derived` is R1 (it said R3) and the daily-log editor calls `AttendanceManpower.get`                                                                                                                                                                                                                                                 | Follow-up                                                                                                                                |
| `docs/design/staff-and-company-documents.md` | Question T-4: spec 06's `deployment` is `project_person`, as that design proposes                                                                                                                                                                                                                                                                                           | Confirmed here                                                                                                                           |
| Dashboards design                            | The tile inputs of section 9.6                                                                                                                                                                                                                                                                                                                                              | Follow-up                                                                                                                                |
| ADR-0018                                     | Register the `pm.attendance.*` keys of section 10.2                                                                                                                                                                                                                                                                                                                         | Follow-up                                                                                                                                |

## 15. Open questions

UNVERIFIED legal items stay as they are.

| #     | Question                                                                                                                                                                                    | Proposal                                                                                                                                                                    |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AQ-1  | Retention of attendance events and their grants. Spec 06 §7.1 ships no legal default                                                                                                        | Keep until the tenant's rule applies. Purge the inbox payload after 90 days. Ask counsel (Q-L7)                                                                             |
| AQ-2  | Must the muster list work on a gate console with no network during an evacuation?                                                                                                           | Yes: the console caches a snapshot every minute. It is a second slice-4 item if the leader agrees                                                                           |
| AQ-3  | Worker photo at an attended kiosk (ADR-0010 D3 allows it for attended profiles). PDPL basis is UNVERIFIED (Q-L7)                                                                            | No photo in R1. `attended_qr` then rests on a staff member seeing a name. Revisit after the PDPL review                                                                     |
| AQ-4  | Device routes use the inbox key (`device_id`, `device_seq`) as the idempotency store, not the R6 `Idempotency-Key` store                                                                    | Accepted deviation for device routes only. Staff routes use R6                                                                                                              |
| AQ-5  | May the host (a consultant or the owner) own a device? It would then be the `originator` grantee                                                                                            | Allow it, because a host may run a gate for a client with no main contractor yet                                                                                            |
| AQ-6  | `card` mapped to `vendor_asserted`, and `qr` at an attended kiosk mapped to `attended_qr` (A4). No `unattended_card` value exists                                                           | Keep the five values of D3 and accept that a card is possession only                                                                                                        |
| AQ-7  | Biometric lawful basis, consent, retention and IP in logs under the PDPL                                                                                                                    | UNVERIFIED (Q-L7). This design stores no biometric data. It cannot settle the client's own device processing                                                                |
| AQ-8  | Hours on site (first in, last out)                                                                                                                                                          | R3 with the attendance day. R1 shows headcount                                                                                                                              |
| AQ-10 | Timing of the 401 for an unknown tenant or device versus a bad signature                                                                                                                    | The signature comparison is the same. The database round trip is not. Bound it with a per-key-id rate limit and jitter. A statistical timing test is a later hardening step |
| AQ-9  | The late and absent thresholds (`shift_start_local`, grace, cutoff)                                                                                                                         | Product defaults per project. No legal value is invented                                                                                                                    |
| AQ-11 | Section 2.5 makes the device owner the originator and the employer the addressee. A record-only employer cannot read, and a client that owns a gate would be granted other companies' names | The holder of the worker is the originator. The device owner is the addressee only when it is not a developer or consultant                                                 |
| AQ-12 | The grant guard of `named-people-privacy.md` section 3 also refuses a consultant its own people                                                                                             | Refuse a developer or consultant unless it holds that worker                                                                                                                |
| AQ-13 | The stored `attendance_headcount` of section 2.6                                                                                                                                            | Compute presence counts on read, as for deployed: per company and total only, each number passing privacy section 5, `null` when it may not be shown                        |
| AQ-14 | Live counts show that a person of a company arrived, and when                                                                                                                               | Accept it: a number, never a person                                                                                                                                         |
| AQ-15 | No vendor document read describes the HMAC batch signature of the generic push contract (2026-12-23, [research](../research/local-verification-2026-12.md), Part B)                         | Every vendor needs a gateway or the CSV import. Open until a client names its system                                                                                        |
| AQ-16 | Vendor records carry their own ids, not our `device_seq`, and some times carry no time zone (BioTime samples)                                                                               | The adapter keeps a stable sequence per device; a time zone is set per terminal. Status: from the vendor's public documents, not tried on a server                          |
| AQ-17 | Direction is not shown in every vendor's events, and method codes differ                                                                                                                    | A direction rule (for example from the door) and a method map per vendor. Status: proposal                                                                                  |
| AQ-18 | Vendor servers may hold biometric templates (BioTime and the Anviz cloud, per their own pages)                                                                                              | Tell the client; the platform never receives templates. A PDPL transfer check before a client uses a vendor cloud. Status: vendors' own statements                          |
| AQ-19 | Hikvision and HID documents could not be read (HTTP 403)                                                                                                                                    | Ask the vendor or the client's installer for the guides. Status: unknown                                                                                                    |
