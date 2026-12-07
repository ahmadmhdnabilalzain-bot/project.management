# 0020. In-app chat and record-linked discussion, built on PostgreSQL with signal-only real-time delivery

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session (technical decision, drafted by a worker session). The reach rule (D4) depends on open owner question j.

## Context

The owner wants chat inside the app (ledger L-041, recorded by the leader and not yet on `main` when this was written), so that a contractor can message the consultant, the consultant can message the client, and nobody needs email or phone calls for project matters. The product is meant to be the only tool a site needs (L-014, L-016), so project talk that leaves for WhatsApp or email also leaves the record.

Chat is harder here than in a normal SaaS product, for four reasons:

- **Several companies share one project (L-023).** A project is hosted by one tenant and the other parties work inside it as guests (ADR-0005). Row-level security (RLS) separates tenants, **not** parties. A message must reach exactly the people it was written for, and a subcontractor must never read a conversation between the client and the consultant.
- **Money visibility follows the contract (L-039).** A subcontract's commercial content is visible only to that subcontract's parties, while site status is visible project-wide. A chat channel is free text, so the platform cannot police what is typed. What it can police is **who is in the room**.
- **Messages are evidence.** In a dispute, chat is the first thing both sides produce. Retention, legal hold, export and integrity matter more than in a team-chat product. At the same time, a chat message is **not** a formal notice, instruction or approval under the contract, and the product must not let people believe it is.
- **Every extra stateful service is installed once per client (L-031).** Government clients (L-030) keep data in-country on hosting of their choice. A SaaS chat service, or a second database, would sit outside our RLS and our residency choice.

Dependencies and inputs:

- ADR-0004 (stack), ADR-0005 and its amendments in PR #42 (tenancy, the table classes TEN, WSH, GRT and PRV, party scope), ADR-0007 (attachments), ADR-0011 (browser session, the `__Host-` cookie, 5 sessions per user), ADR-0013 (outbox), ADR-0014 (approval engine, PR #43).
- **ADR-0015** (PR #59, notifications and My Work: signal-only SSE, ids in events, `describe` content port) and **ADR-0016** (PR #63, search: candidate step plus RLS confirmation). Neither is merged. This ADR assumes their proposed text and lists the changes it needs from them under "Required changes".
- **Party catalogue v2** (`docs/product/PARTIES.md`, PR #62, not merged): nine party classes, appointment types, `appointed_by_participant_id`, `contract_party`, record-only parties (L-040), and table class CON (contract-scoped, ADR-0005 Amendment 4 in that PR).
- Spec 01 (`docs/product/modules/01-platform-core.md`): conditions A1 to A9 (section 3.2), sensitivity classes S0 to S4 (section 3.5), the permission catalogue (section 3.3), retention and legal hold (R-16, AC-19), audit events (R-12).
- Threat model (`docs/security/threat-model.md`): T-02 (cross-party access and its side channels), T-18, D-04, D-14, D-16, TB7 (operators).

Leader rulings that bind this ADR: L-039; the table classes TEN, WSH, GRT and PRV, with CON to come; a hidden id in a path is `404 NOT_FOUND`, a hidden id in a body is `422 REFERENCE_INVALID`, and there is no `POLICY_DENIED`; every table is under `FORCE` RLS and **no runtime read path bypasses RLS**; audit events carry ids and hashes only.

### Requirements

| ID | Requirement | Source |
| --- | --- | --- |
| CH-1 | Direct messages, project channels and threads attached to a record, in English and Arabic | L-041 |
| CH-2 | Who may message whom is a policy-service rule, configurable per project, and fails closed | L-041, owner question j |
| CH-3 | A conversation never reaches a person outside its membership, across tenants, projects and parties | ADR-0005, T-02 |
| CH-4 | A subcontract commercial channel has the contract's parties as members and nobody else. Money visibility never widens any membership | L-039 |
| CH-5 | A chat message is not a formal notice, instruction or approval. Any message can be converted into a formal record through the normal workflow | L-041, contract practice |
| CH-6 | Retention, legal hold, export and integrity suited to evidence. Edits and deletes never destroy evidence while a hold applies | Spec 01 R-16, D-14 |
| CH-7 | Notifications and search go through ADR-0015 and ADR-0016 only. No message body in a log, a metric, a push payload or an event | Standards §5 |
| CH-8 | Abuse limits: rate limits, mention limits, file types, malware scanning, blocking | Standards §7 |
| CH-9 | Mobile and offline: queued sends with idempotency keys | ADR-0004 (Expo) |
| CH-10 | Delivery of a new message within 5 seconds p95 to a connected user (product default, same target as ADR-0015 N-4) | ADR-0015 |

If nothing is decided, people use WhatsApp for site instructions and the platform holds none of the evidence.

## Decision

**Chat is one platform module (`apps/api/src/modules/platform/chat`) that stores messages in PostgreSQL under forced RLS, with a new membership-scoped table class (MBR) so that a conversation's rows are readable only by its members. Real-time delivery reuses the ADR-0015 SSE channel with a signal-only event, and sends are plain HTTPS `POST` requests with an idempotency key. Who may message whom is evaluated by the policy service from a per-project reach profile that is OFF until a project administrator switches it on, and any missing or unknown input denies. A chat message is an informal communication: it never starts a contractual clock, and the "convert to record" flow is the only way a message becomes a formal item.**

```mermaid
flowchart LR
  C[Web or mobile client] -- POST message, Idempotency-Key --> A[Chat API]
  A -- 1 reach and membership, policy service --> P[@pm/policy]
  A -- 2 tenant transaction, MBR RLS --> DB[(chat_message and chain)]
  A -- same transaction --> O[(outbox, ADR-0013)]
  O --> PL[ADR-0015 planner]
  PL -- signal k=c --> V[Valkey pub/sub per user]
  V --> S[SSE stream, ADR-0015 D3]
  S -. signal only .-> C
  C -- GET sync, cookie, re-authorised --> A
  PL -- optional email or push, no body --> N[Channels]
  A -- attachment link --> D[Documents module, ADR-0007]
```

### D1. Transport: SSE signals plus HTTP POST, no WebSocket in R1

- **Down:** the ADR-0015 SSE stream carries a new signal `{"k":"c"}` ("chat changed"). It carries no ids, no counts and no text. On a signal the client calls `GET /v1/projects/{projectId}/chat/sync?after=<cursor>`, which re-authorises every row (D5). Coalescing, the 5-stream cap, the 10-minute stream life, the heartbeat that does not extend the session, and the polling fallback are the ADR-0015 D3 rules, unchanged.
- **Routes are project-owned.** Chat belongs to a project, so **every route lives under `/v1/projects/{projectId}/chat/...`**: conversations, messages, sync, DMs, convert, reports, blocks and exports. The project is resolved and the caller's membership checked first (ADR-0005), as for every project route, so a `projectId` the caller cannot see is `404 NOT_FOUND`, and a conversation or message id in the path that the caller cannot see is `404 NOT_FOUND` too. Every route has a per-project BOLA test entry (threat T-02 control 6), including a conversation id from project A used under project B. There is no cross-project chat list. The `k=c` signal carries no project, so after a signal the client syncs each project it belongs to that has chat enabled, using the per-project ETag so unchanged projects cost one cheap request.
- **Up:** `POST /v1/projects/{projectId}/chat/conversations/{id}/messages` with a required `Idempotency-Key` (D12). It is an ordinary authenticated request, so the ADR-0011 CSRF guard, rate limits and audit apply with no new auth path.
- **No typing indicators and no presence in R1.** They need a bidirectional channel and a fan-out of high-frequency ephemeral state, and they leak who is online to other parties. Read receipts are per user in R1 (D9) and are shown only inside a conversation.
- **Mobile (Expo).** A WebSocket is a foreground-only channel on iOS, because iOS suspends a backgrounded app within about a minute and a plain data connection earns no background exemption (sources below). The mobile client therefore uses push (an ADR-0015 channel-port addition in R2) to wake the user, and resyncs through `GET /v1/projects/{projectId}/chat/sync` on foreground, on reconnect and on every push. SSE works in the foreground on mobile through a streaming `fetch` or an event-source polyfill, with the same polling fallback. A WebSocket would not improve the background case, which is the one that matters on site.
- **Render and OpenShift.** SSE is plain HTTP, so it needs no special ingress feature beyond the ADR-0015 requirement to disable response buffering and negotiate HTTP/2. A WebSocket needs an upgrade-capable ingress, sticky routing or a shared fan-out, and a per-client check of the `Origin` header. The restricted OpenShift route and the Render proxy both pass SSE the same way as other long responses. Their WebSocket support is UNVERIFIED in this ADR (not checked against provider documentation).

### D2. Storage: PostgreSQL, membership-scoped, append-only with tombstones

All tables carry `tenant_id` and `project_id`, are under `FORCE` row-level security, use composite foreign keys that include `tenant_id`, and are listed in the table-class fitness registry (ADR-0005 Amendment 2). The structure is in two layers:

| Table | Purpose | Class |
| --- | --- | --- |
| `chat_conversation` | `kind` (`dm`, `channel`), `reach_basis` (frozen snapshot of why a DM was allowed, D4), `state` (`open`, `frozen`, `archived`), `chain_head`, `next_seq`, `next_chain_no`. **No `contract_id`** | MBR |
| `chat_conversation_con`, `chat_member_con`, `chat_message_con`, `chat_message_revision_con`, `chat_report_con`, `chat_report_copy_con`, `chat_restriction_con`, `chat_hold_con`, `chat_export_job_con`, `chat_export_grant_con` | the **contract-channel siblings** of the tables above, each with `contract_id NOT NULL`. **One class per table (ruling R9): no table has a nullable `contract_id` with a conditional policy.** The siblings are generated from the same definitions, so they cannot drift | MBR plus CON |
| `chat_thread_wsh`, `_grt`, `_con`, `_prv` | record threads (D3a): `record_ref`, the **record's class, `contract_id`, `owner_org_id` and grant key copied at thread creation**, `scope` (`shared`, `party_internal`), `state`, the same chain columns. One definition generates the four tables, as ADR-0016 does for search entries | the record's own class predicate (WSH, GRT, CON or PRV) |
| `chat_member` | conversation, user, `role` (`member`, `admin`), `joined_at`, `left_at`, `last_read_seq`, `receipts_visible`, `muted_until` | MBR (own rows) |
| `chat_message` (and `chat_thread_message_*`) | `seq`, `chain_no`, `sender_user_id`, `sender_participant_id`, `body_mac` (keyed HMAC of revision 0), `state_mac` (keyed HMAC of the current revision), `chain_mac`, `mac_key_id`, `client_msg_id`, `client_created_at`, `created_at`, `current_rev`, `edited_at`, `deleted_at`, `deleted_by`, `purged_at`, `converted_to` (record ref), `evidence_locked`, `row_version` (integer, incremented on every permitted update). **No body column**: bodies live in revision rows | the conversation's or thread's classes |
| `chat_message_revision` (and thread twin) | `rev_no` (0 is the original), `body`, `body_mac`, `chain_no`, `chain_mac`, time. Append-only. A retention purge sets `body` to NULL and keeps every MAC | the message's classes |
| `chat_report`, `chat_restriction` | abuse reports and administrator mutes (D10). Each takes **its conversation's class** (MBR, or CON for a contract channel), is visible only to the reporter and to the moderators allowed for that class (D10), and is **never WSH** | MBR or CON |
| `chat_block` | a user's block of another user within a project (D10). It is **the blocker's own row** (`blocker_user_id = app.user_id`), so the blocked user cannot read it | PRV (own row) |
| `chat_report_copy` | the frozen copy of a reported message (D10) | as its report |
| `chat_export_grant` | per-job read grants for an export of a conversation that is not a contract channel (D8) | TEN, readable only by the export role |
| `chat_export_grant_con` | the same for a **contract channel**, with `contract_id NOT NULL`: grants are CON-derived, so an export of a contract channel is readable only through grants that the CON restrictive policy lets the contract's parties' export approvals create (R7, R9) | CON, readable only by the export role |
| `chat_reach_rule` | per-project reach profile and overrides (D4) | TEN |
| `chat_hold`, `chat_export_job` | legal hold and export (D8) for everything that is not a contract channel. A hold or export of a contract channel lives in `chat_hold_con` and `chat_export_job_con` | TEN |
| `chat_contract_reach_flag` | the contract reach flags (D4 rule 6), one row per contract and side | CON |

**New table class MBR (member-scoped).** TEN, WSH, GRT and PRV decide visibility by tenant, project, grant or owning organisation. A direct message between two people is visible to neither "the project" nor "an organisation", so none of them fits, and WSH would leave the policy service as the only barrier between the client and a subcontractor reading each other's DMs. MBR adds one **restrictive** policy to the WSH predicate: the row's conversation must have a `chat_member` row for `app.user_id` with `left_at IS NULL`. This needs a fourth session variable, `app.user_id`, set per request beside the three in ADR-0005 Amendment 2. Membership is a **second barrier**. The first remains the policy service (D4, D5). Both must pass.

- To avoid a recursive policy on `chat_member`, the membership test is one `STABLE` boolean `SECURITY DEFINER` function `chat_is_member(conversation_id)` that reads only `chat_member` and `app.user_id`. **It follows the ADR-0016 search pattern exactly:** `chat_member` is owned by a `NOLOGIN` role `pm_chat`, has row security **enabled but not forced** (so only its owner role passes without a policy, and no login role is the owner), `chat_is_member` is owned by `pm_chat`, and `pm_app` reads `chat_member` only through policies. `REVOKE EXECUTE ON FUNCTION chat_is_member FROM PUBLIC`, then `GRANT EXECUTE` to `pm_app` only. **The leader accepted it as the second registered `SECURITY DEFINER` exception, a deliberate addition to the rule that search is the only one**, under the same conditions as the search functions: an owner role with `NOLOGIN`, a pinned `search_path`, the tenant read from the transaction setting with failure closed when it is unset, ids or booleans only (it never returns rows and takes no user id), an entry in the fitness registry, and mutation tests (remove the function's tenant check, or point it at another user, and the isolation matrix must fail).
- **System paths run as dedicated roles, with policies and no bypass.** The **membership reconciler** runs as `pm_chat_reconciler` and the **retention purge** as `pm_chat_purge`, both `NOLOGIN` roles used by the worker through `SET ROLE`. Each has policies `TO <role>` for **exactly the commands it needs** (the reconciler inserts and updates `chat_member` rows; the purge nulls `body` and sets `purged_at`), each policy still requires the tenant and project variables, and neither role has `BYPASSRLS`, following the `pm_search_writer` pattern in ADR-0016 (PR #63). A fitness test lists the policies per role and fails on any command not in the role's declared set.
- A message row is **never updated in place** except the three columns that implement edit, delete and conversion (`edited_at` with a new revision row, `deleted_at`, `converted_to`). A trigger rejects any other update and every delete. The hard purge is a retention job running as a dedicated role, blocked by a hold (D8).
- **Size limits (product defaults, configuration):** body at most 4,000 Unicode characters after NFC normalisation, empty or whitespace-only bodies rejected, at most 5 attachments per message (ADR-0007 limits also apply), at most 10 mentions.
- **Format:** plain text. No HTML and no Markdown rendering in R1, so there is no stored-XSS surface. The client renders `http` and `https` links only, showing the host, with `rel="noopener noreferrer"`. The server never fetches a link, so there is no link-preview SSRF path (threat T-32 family).
- **Ordering and integrity.** `seq` is the gapless message order per conversation. `chain_no` is a separate gapless counter of **ledger entries**: a new message and a new revision each take the next `chain_no`. Both counters are assigned under a row lock on the conversation (`next_seq`, `next_chain_no`) inside the sending transaction. `chain_mac = HMAC(key, previous chain_mac || canonical(chain_no, entry kind, message id, rev_no, sender_user_id, created_at, body_mac))`, using the audit log's canonicalisation (lowercase UUIDs, whole-millisecond times). **The chain therefore covers the immutable original and every revision row**, so an edit can neither hide an earlier text nor alter the order. `state_mac` is a separate keyed hash of the message's **current** state (`current_rev`, `deleted_at`, `converted_to`, `evidence_locked`), recomputed on each permitted update, so a tampered flag is detected without rewriting history.
  - **Keyed, not plain.** Every hash of message text kept in the chain, the audit log or an export manifest is an **HMAC-SHA-256 under a per-tenant key from the key port** (ADR-0012), recorded as `mac_key_id`. A plain hash of a short message such as "OK" or "approved" can be guessed by trying candidates, so a plain hash would leak the text. Keys rotate through the key port. Old key ids stay available for verification until retention ends.
  - **The update trigger allows exactly these columns on `chat_message`:** `row_version`, `current_rev`, `edited_at`, `state_mac`, `deleted_at`, `deleted_by`, `purged_at`, `converted_to` and `evidence_locked`. Every other column is immutable, there is no `body` to change, and every `DELETE` is rejected. A body change inserts a `chat_message_revision` row and a chain entry. Revision rows accept no update except the retention purge nulling `body`.
  - **Edit, delete and convert change a message, so they are concurrency-controlled.** `PATCH .../messages/{messageId}` (edit), `DELETE .../messages/{messageId}` (tombstone) and `POST .../messages/{messageId}/convert` all require **`If-Match`** carrying the message's ETag. Every response that returns a message carries `rowVersion` and the ETag. A mismatch is `409 STALE_VERSION`. Two administrators converting the same message therefore cannot both succeed: the second gets `409 STALE_VERSION`, because the first conversion set `converted_to` and raised `rowVersion` (test plan 22).
  - **Purge keeps hash-only tombstone rows.** The retention job nulls `body` in every revision, sets `purged_at`, and keeps the row with all MACs, so the gapless `seq` and `chain_no` sequences and the chain still verify after the text is gone.
  - A nightly verifier recomputes the chain and every `state_mac` and exports `chat_chain_verify_failures_total`. The row lock serialises one conversation only. A conversation sustains about the rate limit of D10, far below what a row lock allows.
- **Attachments** go through ADR-0007 only: the chat module stores an attachment link (`record_type = chat_message`), the file stays unusable until scanned, and access follows the message's visibility. No chat-specific upload path exists.

### D3. Conversation kinds

| Kind | Membership | Visibility test at read time |
| --- | --- | --- |
| `dm` | exactly two users, fixed | MBR membership **and** reach (D4) for sends. Reading history needs membership and project membership only (D4 "Loss of reach") |
| `channel` | a project administrator or any holder of `chat_channel:create` defines a **membership rule** from a fixed catalogue (D4): party classes or types, roles, named participants, plus explicit adds. The reconciler materialises it into `chat_member`. Channels are created **empty by default**: nothing is auto-created and nobody is auto-added | MBR plus `chat_channel:view` plus A1 |
| `channel` with `contract_id` (a **contract channel**, for example a subcontract's commercial channel) | the participants of the contract's two `contract_party` rows who hold a role on that contract, and nobody else (CH-4, D6) | MBR plus CON plus `chat_channel:view` |
| `record_thread`, `scope = shared` | no stored list: anyone for whom `canView(actor, record_ref)` is true and who holds `chat_message:create` | the **record's class predicate in RLS** (D3a) **and** the policy service's record view check, evaluated at read time for the page in one batch, as in ADR-0015 D2 |
| `record_thread`, `scope = party_internal` | members of `owner_org_id` who can view the record | as above, with the PRV predicate (`owner_org_id`) |

- **One shared thread per record and one internal thread per owner organisation and record** (unique index). A thread is created on first use, never by a bulk job.

**D3a. Record threads and RLS.** A record thread is not a membership room, so the MBR barrier does not apply to it, and it must not fall back to "allowed because app code said so". Thread tables are generated per **record class** (`chat_thread_wsh`, `_grt`, `_con`, `_prv`). At thread creation the chat module copies from the record the class, `contract_id` (CON), `owner_org_id` (PRV) and the grant key (GRT), inside the same transaction that proves `canView(record)`. Each table carries exactly its class predicate from ADR-0005 Amendment 2, so a thread of a contract record is readable only by that contract's parties, in the database, whatever the application does. A consumer of the record's class and scope events (move to another contract, grant change, class change) rewrites the copied columns, and the read-time `canView` stays as the second barrier.

- **A record thread's participant set** is the **authors who have posted in it, plus the record's current viewers who can see it** (policy `canView`, resolved at read time). It is not stored as a list. A user who posted and later lost sight of the record keeps no access to the thread, though their messages remain for the others.
- **Read-state without weakening the barrier.** `chat_thread_read` (`user_id`, `thread_id`, `last_read_seq`) is class PRV to the user (`user_id = app.user_id`). Its `WITH CHECK` contains `EXISTS (SELECT 1 FROM <thread table> WHERE id = thread_id)`, and a subquery in a policy runs under the invoker's RLS on the thread table. So a read-state row can be written only for a thread the user can already see, enforced by the database. The first read is: read the thread under RLS (`404` if not visible), then upsert the read-state. The row holds ids and a number, never content, and it is never exported (D8).
- A shared thread supplements the record's own comment and review fields (for example approval comments in the ADR-0014 decision rows). It does **not** replace them: a review decision and its comment stay in the workflow, because they are part of the formal record (spec 01 R-8).
- **Who sees a thread follows the record.** When a record becomes hidden to a user (a grant revoked, a location scope changed, spec 01 R-21 within 60 seconds), its thread disappears from that user's list at the next read, and the sync endpoint returns nothing for it. Hygiene consumers (E-07 and E-08 events) also mark read-state rows hidden, but the read-time check is the control.
- **The project assistant is outside chat.** The project assistant (ADR-0008 Amendment 2) is a widget with its own surface, not a chat member: it never joins, reads or posts in a conversation, and it has no `chat_*` permission.

### D4. Who may message whom: a policy-service rule, OFF by default, fail closed

The owner has not decided this (open owner question j), so the platform ships the **mechanism** and a **proposed profile**, and no project can use chat until its administrator enables it.

**Project setting (class TEN, `chat_reach_rule`).** `chat.reach_profile` has the values `off` (the default and the value for every project that has never set it), and `linked` (the proposal below). The setting is changed by a holder of `chat_channel:admin` for the project's host organisation, and the change is audited. There is no `open` profile in R1: a profile that lets any member message any member cannot be expressed, which keeps the mechanism from being switched into a source of cross-party leaks by one click. Whether to offer one is owner question j. **The host cannot widen the profile by class or by pair.** The only widening is the contract-scoped flag in rule 6.

**The rule.** `canMessage(actor, targetUserId, project)` is a pure function in `@pm/policy`. It returns `allow` or `deny` with a reason code recorded in the audit event. It allows only if **all** of the following hold. Each line has a stated failure that means deny.

1. `chat.reach_profile` is not `off`.
2. The actor and the target are both **active members** of the project (A1) with a **platform-user** access mode. Record-only parties (L-040, for example authorities) are never targets.
3. Neither side is suspended, removed or blocked: no `chat_block` in either direction, no `chat_restriction` on the actor (D10).
4. The actor holds `chat_dm:create` and the target holds `chat_dm:view` (both new catalogue entries).
5. **A reach link exists** between the actor's participant and the target's participant (profile `linked`):

   | Link | Meaning | Source data |
   | --- | --- | --- |
   | `same_org` | one organisation | `participant.organisation_id` |
   | `contract` | the two participants are the two parties of one contract on this project, directly | `contract_party` |
   | `appointment` | one appoints the other | `appointed_by_participant_id` |
   | `supervision` | the actor's participant holds the contract role `engineer`, `administrator`, `pmc` or `pqs` on a contract that the target's participant is a party to, or the reverse | `contract_party` roles (PARTIES.md §2) |
   | `client_channel` | the client class messages the PMC and the consultant class, and the reverse | party class |

   Examples under the proposal: contractor to consultant, yes (supervision). Consultant to client, yes (client channel). Client to PMC, yes. Main contractor to its subcontractor, yes (contract). Client to a subcontractor, **no** (no link) unless the main contractor has allowed it for that subcontract (rule 6). Subcontractor to the consultant, **no** by default, so a subcontractor reaches the consultant through the main contractor; the main contractor can allow it (rule 6). Verifiers (testing laboratories, inspection agencies) and authorities are **record-only in R1** (L-040 and the R1 party decision), so they are never targets and no example allows them. The `appointment` link is kept in the table so that R2, when verifiers log in, needs no rule change. Everyone to everyone, no.
6. **Contract-scoped reach flags (the only widening).** The ruling is that a subcontractor reaches the client only if its main contractor allows it. The flags live in a small CON table of their own, `chat_contract_reach_flag`, with one row per **contract and side**. The main contractor's side row holds `sub_may_message_client` and `sub_may_message_consultant`, both **false by default**. They are set only through the registered `SECURITY DEFINER` function `chat_set_contract_reach_flag(contract_id, flag, value)` (pinned `search_path`, **no tenant argument** (the tenant comes from the transaction setting and the function fails closed when it is unset), `REVOKE EXECUTE FROM PUBLIC` and a grant to `pm_app` only, an entry in the fitness registry, and mutation tests). **Each side of the contract can set only its own row.** The side (employer or contractor) is **resolved from the caller's participant on that contract and is never passed in**. The caller must hold `chat_channel:admin`. The route is `PUT /v1/projects/{projectId}/chat/contracts/{contractId}/reach-flags/{flag}` with `{ "value": true }`: a contract that is missing, or hidden from the caller, is `404 NOT_FOUND` on the path, and a `flag` that is not one of the defined names, or a non-boolean `value`, is `422 VALIDATION_FAILED`. The function repeats these checks itself, so calling it directly cannot bypass the route. `contract_party` is not touched: it is written only by registered functions of the contracts module and only the employer side changes parties. The change is audited (`chat.reach_flag_changed`, carrying the contract id and flag, or `subject = profile` for a profile change), and **the host project administrator cannot set or override them**, even when the host is the consultant or the owner. A flag allows the subcontractor's participant to message the named class **on that contract only**. In R1 the reach rule reads only the main contractor's side row. The subcontractor's side row exists, empty, so a later flag needs no schema change. There is no class-wide or project-wide override, no pair override, and no rule that can reach a record-only party, override a block, or admit a user into a contract channel (D6). The recipient side still needs `chat_dm:view` and the recipient may block.
7. **Fail closed.** An unknown party type, a missing contract link, a missing appointment, a policy-service error or an evaluation that exceeds its deadline (200 ms, a product default) returns `deny`. There is no fallback to "allowed". A new party type from PARTIES.md has **no** link until the table above is extended in code, so adding a type never widens chat by accident.

**Responses.** `POST /v1/projects/{projectId}/chat/dms` takes `targetUserId` in the body. A target who does not exist, is outside the project, is blocked, is record-only, or fails the rule all return the same `422 REFERENCE_INVALID`, with the same body and within the same timing budget, so the endpoint is not an existence oracle for people (spec 01 section 4.5). A conversation id in a path that the caller cannot see returns `404 NOT_FOUND`. There is no `POLICY_DENIED`. The deny reason is written to the audit event and to a metric (`chat_reach_denied_total{reason}`), never to the response.

**When it is evaluated.**

- At DM creation, and again on every send, using the policy service's resolved-permission cache (the 60-second effect of spec 01 R-21 applies).
- For channels: at create, at every membership reconciliation, and on every send, where the sender must be a current member whose participant still satisfies the channel's rule.
- `reach_basis` records the link that allowed the DM (for example `contract`, plus the contract id). It is a snapshot for audit and diagnosis, not the control.

**Loss of reach.** If the link ends (a subcontract is terminated, a participant is removed, an appointment ends, a profile is switched off), the conversation becomes `frozen`: sends fail with `422 CONVERSATION_READ_ONLY`, history stays readable by its members who are still project members, and holds still apply. A user removed from the project (A1) loses access to **all** its conversations at once, including history. A user's earlier messages remain for the others, because they are project records.

**Who is allowed in a record thread** is not a reach question: it is `canView(record)`. Formal workflow talk must never be blocked by a personal block or a reach profile. Blocks and the `off` profile therefore do not apply to record threads (D10).

### D5. Authorisation at every read, and no side channel

- **Every read runs inside the tenant transaction** with the four variables set, so MBR and the other classes apply, and then the policy service checks the page in one batch (`canView` for record threads, membership and reach-independent project membership for the others), as in ADR-0015 D2. Rows the policy denies are omitted, not masked.
- **Unread counts** are computed from `chat_member.last_read_seq` against `next_seq` only for conversations that survive the batch check, capped at 99 with a `capped` flag, as ADR-0015 counts are. A hidden conversation can never raise a badge.
- **No cross-conversation reads.** There is no endpoint that lists "all messages in the project". A conversation id plus a user are always required.
- **The sync endpoint** returns, per conversation the user may see: id, kind, label, last message `seq` and time, unread count, and for the conversation the client has open, the messages after the client's cursor. The cursor is opaque, signed with the platform HMAC key and bound to the user and tenant (as ADR-0015), so it cannot be replayed across users.
- **Platform staff have no read path.** Support "view as" (ADR-0005 Amendment 2) sets the variables to the target's values, which includes `app.user_id`, and is therefore an audited, time-limited impersonation. It is **not available for chat** in R1: a chat read by support is refused, because a DM would otherwise be readable by a support agent. Support diagnoses with ids, counts and hash chains, never bodies.

### D6. Subcontract commercial channels and money visibility

- A **contract channel** has `contract_id` and class CON. Its membership predicate takes **only** these inputs: the two contracting participants, and the users of those participants who hold a role on that contract. The reconciler **ignores** sensitivity clearance (S2), grants on GRT records, and project-wide permissions such as `ipc:view`. Holding commercial visibility elsewhere never adds a person to a contract channel, and a user who loses the contract role is removed at the next reconcile and cannot read at the next request.
- **Explicit adds are rejected** for users outside those participants (`422 REFERENCE_INVALID`). The main contractor's QS, the subcontractor's commercial manager and the client's cost consultant may be in the room only because the contract names them.
- **Site status channels stay project-visible.** A channel about progress, delays or manpower is an ordinary channel, with the ordinary reach rules (L-039).
- Chat content cannot be inspected for commercial figures and the platform does not try (no classifier in R1). The UI states that rates, prices and wages do not belong in an open channel, and a sensitivity warning appears in any non-contract channel that has more than one party. Chat content is classed **S1 for storage and logging** (visible to members only) and an S2, S3 or S4 field never travels in a chat **event** (D7).

### D7. Notifications, search and events

- **Events** (ADR-0013 thin envelopes): `chat.message_posted` carries `conversationId`, `messageId`, `seq`, `senderUserId` and `kind`. It never carries a body, a title or a mention text. Mentions are carried as `mentionedUserIds`. **All JSON fields in requests, responses, events and sync payloads are camelCase** (`conversationId`, `messageId`, `rowVersion`, `lastSeq`, `unreadCount`, `nextCursor`), and database columns stay snake_case.
- **Notifications** use ADR-0015 only. The chat module registers three types: `chat.dm` and `chat.channel_message` (class `activity`: in-app on, email off by default, quiet hours defer, grouping within 5 minutes by conversation) and `chat.mention` (class `activity`, plus a My Work row `source = chat_mention`, closed when the user reads past it). A user can mute a conversation. Chat is **never** a mandatory class: no safety or deadline signal travels by chat. **For contract channels, `chat.message_posted` and the planner's notification rows are CON**: ids only, consumed only by contract-party consumers, and stored in ADR-0015's `notification_con` table, so a notification of a commercial channel cannot be read by anyone who is not a party to the contract.
- **Deep links, references and previews resolve as the viewer.** An in-app record reference in a message (for example `RFI-0012`, or a link to a variation) is rendered as plain text, an id only, **unless the viewing user passes `canView` on it**, resolved per viewer when the page is built. Two members of one conversation can therefore see different things: one a link, the other the bare id. The notification row, the 80-character in-app preview and the My Work mention row are built **as the recipient**: the ADR-0015 `describe` port runs with the recipient's identity, inside a transaction with the recipient's variables set, so MBR and CON apply, and the preview of a message the recipient can no longer read is never produced. A notification stores ids only and is rendered at read time, so a member removed from a conversation sees nothing of it.
- **Email and push carry no message text and no sender name.** The English and Arabic template says only that there is a new message and gives a deep link. The lock-screen and mail-preview surfaces are third-party reachable (TB8). Inside the signed-in app the preview shows the sender name and the first 80 characters.
- **Real-time loss and fan-out limits.** A Valkey pub/sub signal is delivered at most once, so a lost signal must not leave a conversation stale. The client therefore **polls `sync` every 30 seconds for the conversation it has open, and every 60 seconds for the list** (the ADR-0015 safety refetch), with `ETag` and `If-None-Match`, even while the stream is connected. A Valkey outage test (test plan 15) proves that messages still arrive within the poll interval and that nothing is lost, because rows are in PostgreSQL. A **channel has at most 200 members** (product default), so one message causes at most 200 signals, produced in batches by the planner and never inline in the send. A **per-project aggregate rate cap** of 600 messages a minute (D10) bounds the whole project.
- **Search.** Chat is **excluded from global search in R1**. ADR-0016 allows a record type in search only if its `view` policy compiles to the stored attributes (tenant, project, party, location, discipline), and "is a member of this conversation" is not one of them. Chat gets a **conversation-scoped and member-scoped** search, an `ILIKE` and full-text query on `chat_message` run under MBR RLS and limited to conversations the user belongs to, using the ADR-0016 Arabic and English normaliser through the search port's text function. A global chat lane needs an ADR-0016 amendment (a member attribute on the entry tables) and is a follow-up.
- **Logs and metrics.** The request logger already strips bodies of sensitive fields. `body`, `text` and attachment names are added to the redaction list, with a test that posts a message and greps every logger sink. Log lines carry ids, lengths, counts and decision reasons. Metric labels never carry ids (cardinality) or content. `chat_messages_total{kind}`, `chat_send_latency_seconds`, `chat_reach_denied_total{reason}`, `chat_chain_verify_failures_total` and `chat_signals_total` are the set.

### D8. Retention, legal hold, export and erasure

- **Retention.** Chat messages are **project records**. The default is the tenant's `retention.defaults` for the project (10 years after project closure, a product default and not a statement of law, spec 01 section 7 note), counted from project closure. A tenant may set a shorter chat retention in `retention.defaults`, but not below the project's open life, and a counsel-confirmed floor is an open question. After the period, a retention job purges messages, revisions and attachment links unless a hold applies.
- **Edit.** A sender may edit a message for 15 minutes after sending (product default). Every edit appends a `chat_message_revision` row with the earlier body and hash, and the message shows an "edited" marker. Members see only the current body. Revisions are readable only through a legal export (below), never through the ordinary API. A message that has been converted to a record (D9) or has `evidence_locked` cannot be edited.
- **Delete.** A delete is a **tombstone**: `deleted_at` is set, members see "this message was deleted", and the body stays sealed in the revision row, hidden from the API, until the retention job purges it. **While a hold applies, nothing is hard-deleted, the tombstone is the most a user can do, and the sender, the administrator and the retention job all see the same refusal.** A sender may delete their own message for 15 minutes; after that, only a conversation administrator may tombstone, with a reason. A tombstone writes an audit event with ids and the body hash.
- **Legal hold.** A hold (`chat_hold`, or `chat_hold_con` for a contract channel; permission `chat_hold:admin`, held by the tenant's legal or project administrator role) covers **one of three things**: a **project** (every conversation of it), a **conversation**, or a **user within a project** (every message that user authored in the project's conversations, in any conversation). It has a reason reference and an optional end. **How it is checked.** The control is at purge time: the retention purge runs `NOT EXISTS` over active holds that cover the message's project, conversation or sender, evaluated inside the purge transaction with `FOR SHARE` on the matching hold rows, so a hold placed while a purge runs either blocks it or waits. This also covers **messages not yet sent**, because the check is made when purge is considered, not when the message was written. At send time the transaction reads the active holds and stamps the message with the covering `hold_id`, so that user delete and administrator tombstones are refused as final and so that exports can show why a message is held. Placing and lifting a hold are audited. A hold blocks purge, tombstone purge and revision purge for everything it covers and survives the end of the project. This extends the spec 01 `document:legalhold` concept (R-16, AC-19) to chat. A hold does not widen read access: members see no change.
- **Export (e-discovery).** `POST /v1/projects/{projectId}/chat/exports` (permission `chat_message:export`, header `Idempotency-Key`) creates an asynchronous job over a project, a set of conversations, a date range and, optionally, participants. It produces one package: JSON Lines (one message per line, with revisions and tombstoned bodies marked), a rendered PDF through ADR-0017 document generation, and a manifest with the keyed HMAC of every message (D2) and the conversation chain heads. The package is stored through ADR-0007 with the ordinary download rules (short-lived, audited). The export carries the sender's display name and organisation, never an email address or a phone number.
  - **Dual control for conversations with members of more than one organisation.** A host administrator must not be able to read the consultant's DMs with the client alone. An export that includes any such conversation needs **two approvers who are different users from different organisations, and at least one of them is an administrator of an organisation whose users are members of that conversation** (a holder of `chat_message:export` there). **No pair from the host organisation alone is enough**, even when the host is the consultant or the owner. A conversation whose members all belong to one organisation needs two different users of that organisation. Unless a legal hold already covers it, a written reason is also required. The members' organisations' administrators get an audit-visible notice that an export took place (the event and the filter hash, not the content).
  - **How the export job may read content (a policy, not a third RLS exception).** After the dual approval, a registered `SECURITY DEFINER` function `chat_export_grant_create(job_id)` (same conditions as D2: `NOLOGIN` owner, pinned `search_path`, tenant from the setting, fail closed, a fitness entry) writes **per-job grant rows**, one per conversation in scope, with an expiry. Its permissions are spelled out: `REVOKE EXECUTE ON FUNCTION chat_export_grant_create(uuid) FROM PUBLIC`, then `GRANT EXECUTE ON FUNCTION chat_export_grant_create(uuid) TO pm_app` and to no other role, so the export worker role `pm_chat_export` cannot call it. The API calls it only after the dual approval has been recorded. For a **contract channel** it writes `chat_export_grant_con` (the CON sibling, with `contract_id NOT NULL` and the CON restrictive policy) instead of `chat_export_grant`, and a grant is refused unless both approvals come from parties to that contract. The export worker runs as `pm_chat_export` (`NOLOGIN`, no `BYPASSRLS`). A policy `TO pm_chat_export` lets it `SELECT` message and revision rows only where an unexpired grant for its `app.export_job_id` exists. Grants expire with the job, writing and use are audited, and mutation tests cover them (remove the expiry or the grant check and the export tests must fail). The registered definer functions of this ADR are `chat_is_member`, `chat_export_grant_create` and `chat_set_contract_reach_flag`, beside search (ADR-0016).
  - Every export writes `chat.exported` with the job id, the filter hash, the manifest hash and the approver ids.
  - **Exports of a contract channel are CON end to end.** The export job is a row in `chat_export_job_con`. The package, its PDF rendition and the manifest are stored as CON attachments (ADR-0007), so the **download audience is limited to the contract's parties**. The PDF goes through ADR-0017 with `commercialScope: contract`. The export's audit event and the notice to the members' organisations are CON as well: they are visible to the contract's parties only, and the host receives metadata only.
  - **Read-state is not exported by default.** `last_read_seq` and the thread read rows are private behavioural data of each user. An export may include delivery and read times of a DM only for users who have not opted out of receipts, only when the written reason says they are needed, and the manifest records that the option was used.
  - The platform operator has no export path (TB7). An operator who needs to produce chat to a court does so through the tenant's administrators.
- **PDPL erasure versus project records.** A data-subject erasure request cannot be satisfied by deleting messages that are project records under hold or within a legal retention period. The design supports the lawful middle: **pseudonymise the author** (the user row is anonymised under ADR-0005 Amendment 1, so the message shows "former member"), keep the body, and purge bodies only where the law requires and no hold applies. Which route applies is a counsel question (D-14 family). Audit events are not affected because they hold ids and hashes only. The legal deadlines and bases are UNVERIFIED.
- **When a guest organisation leaves the project.** Messages are project records in the host tenant, so **they stay**. The users of the leaving organisation lose access to every conversation of the project at once (A1), including their own history. Their earlier messages stay visible to the remaining members with the author's name and organisation. A DM with a leaving user becomes `frozen` and read-only for the remaining member. A contract channel whose contract ends is `archived`, read-only for the other party, with its retention and any hold unchanged. There is no automatic copy to the leaving organisation. Its administrators may ask the host to run an export of the conversations their users belonged to, under the dual control above, where one approver must be that organisation's administrator. Legal hold continues to apply to the leaving organisation's messages.
- **User delete is a tombstone only, until retention ends.** A user cannot make a message disappear earlier, and an administrator cannot either while a hold applies. Whether PDPL requires an **early erasure path** that overrides the retention period is a counsel question (listed below), and no such path is built until counsel answers.

### D9. Contractual status, and converting a message into a record

- **Chat is informal.** Every conversation view, in English and Arabic, shows a persistent line: "Messages here are not formal notices, instructions, approvals or claims under your contract. Use the formal record for those." with the actions "Raise RFI", "Request site instruction" and "Raise NCR" (each shown only if the user holds the create permission). The product copy is fixed in the string catalogue (a missing Arabic string fails CI, spec 01 R-32), and a tenant cannot remove it.
- **No chat action ever has a contractual effect.** No message starts or stops an SLA clock (ADR-0014 timers are owned by the engine). No reaction, read receipt or reply counts as acknowledgement, approval, acceptance or a deemed-accepted event. There is no "approve" or "reject" in chat. The chat module cannot call the workflow engine's decision endpoints, enforced by the module-boundary rule (Standards §2).
- **Why this matters.** Standard-form construction contracts require notices to be in writing and in a prescribed form. For FIDIC 2017 (Red Book), practitioner commentary says Sub-Clause 1.3 was expanded, that a notice must be identified as a notice and signed, and that electronic communications must come from the addresses listed in the Contract Data (sources below). For the 1999 edition, the commentary says communications could be delivered by hand, post, courier or an agreed electronic system named in the Appendix to Tender. **The exact 2017 wording was not retrieved from FIDIC's own text and is UNVERIFIED.** The platform's position does not depend on it: the product says chat is not a notice, and a notice goes through a record whose channel the parties agreed in their contract. Whether a record raised on the platform satisfies a given contract's notice clause is a question for counsel and for the contract data, and is listed below.
- **Convert to record.** Any member may convert any message in their conversation into an RFI, a site instruction request, an NCR or another registered record type. The flow:
  1. The client calls `POST /v1/projects/{projectId}/chat/messages/{id}/convert` with `targetType`. The server checks the **audience rules below** and returns a signed, single-use **prefill token** bound to the user, the message, the target type and a digest of the target's audience. The target module's normal create form opens, **prefilled** with the message text and attachments, and shows the audience ("this record will be visible to: ...") before the user submits.
  2. The user submits it through the module's own create endpoint, under the module's own permission (`rfi:create` and so on) and the policy service's normal checks. Chat grants nothing.
  3. The new record stores `source_message_ref` (conversation id, message id, author, time) and shows "created from a chat message by <name>". The original author's text appears as a quotation, attributed, in the record.
  4. The source message gets `converted_to` and `evidence_locked = true`, so it can no longer be edited or deleted by the author, and the conversation shows a system line with a link to the record, visible to those who may view the record.
  5. The attachment files are **linked**, not copied, through ADR-0007.
  6. **Audience rules (a message can leak by being converted).** A conversion changes who can read the text. The server refuses what would widen it: **a conversation of class CON (a contract channel, or a record thread on a CON record) can be converted only to a record that is CON-scoped to the same `contract_id`**, and any other target is refused with `422 CONVERSION_AUDIENCE_MISMATCH`. For every other conversation, the prefill text and each attachment are checked against the target record's audience, and when the target's audience is wider than the conversation's membership the form says so and needs an explicit confirmation by the converter. Attachments are never linked to a record whose audience may not view them (the same code). `VALIDATION_FAILED` stays for other input errors such as the bidirectional-control rejection. The checks run again at submission and use the prefill token's audience digest, so an audience that changed in between fails the submission.
  7. **Converting someone else's DM.** The author is **told before the text is published**: the prefill request writes a notification to the author ("<name> is converting your message to an RFI visible to <audience>") in the same transaction as the token, and the target module's submission is refused until that notice row exists. The author has no veto, because the message is already part of a conversation they chose to hold, but they are never surprised after the fact. A converter who is the message's own author needs no notice.
  An author's words appear in a formal record because a colleague converted them, so the author is told (in-app notification) that their message was converted.
- **Required changes in the target modules.** Each record type that can be a conversion target registers a `fromChatMessage` prefill in its create flow. This is owned by the module (specs 02, 04, 05) and is added when the module exists, never earlier.

### D10. Abuse and safety

| Control | Rule (product defaults, configuration) |
| --- | --- |
| Send rate | 30 messages a minute per user, burst 10, 600 an hour; 120 a minute per conversation, 600 a minute per project in aggregate. Beyond it `429` with `Retry-After` |
| New conversations | 5 new DMs an hour and 20 a day per user, to **new** targets only. An existing DM is not limited by this |
| Mentions | at most 10 per message. A mention resolves only among the conversation's members, so mentioning cannot reveal that a user exists. `@channel` is reserved for conversation administrators |
| Message and file limits | body 4,000 characters, 5 attachments. ADR-0007 limits apply. The chat file allow-list is narrower than the document module's: images (JPEG, PNG, HEIC, WebP), PDF, and common Office formats. **No executables, archives, HTML or SVG** (script risk). Content is sniffed server-side, not by extension |
| Malware | files are unusable until the ADR-0007 scan has passed. A message with a pending or infected file shows a placeholder and no download. An infected file raises a report to the project's chat administrator |
| Blocking | a user can block another user **within a project** (`chat_block`, PRV to the blocker). The blocked user's DM creation to the blocker returns `422 REFERENCE_INVALID`, an existing DM becomes `frozen`, and the blocked user's messages in shared channels are collapsed for the blocker. The block does not hide anyone from **record threads** (formal talk) and does not remove either from a shared channel. It does not tell the blocked user |
| Reports | any member can report a message (`chat_report`). **A report carries a frozen copy of the reported message** (`chat_report_copy`), written in the same transaction by the reporter, who could already see it. **Moderators read the copy and the metadata, never the conversation**, so a report grants no read access to anything else. **Who moderates, by conversation kind:** in a **contract channel**, the administrators of the contract's parties only; in a **project channel**, the host's administrators; in a **DM**, the reporter's own organisation administrator and the host's moderation queue (copy plus metadata). **Who sees what.** The report, the tombstone request and an infected-file report reach only the moderators above, who see the frozen copy and the metadata and nothing else of the conversation. **In a contract channel they reach only administrators who are parties to that contract.** A host project administrator who is not a party to it (the host is the consultant or the owner, and is a party only to its own contracts, L-043) sees **metadata only**: ids, the reason code, counts and times, never content |
| Read receipts | in **DMs** the sender sees when the other person has read a message. In **channels** only a read **count** is shown, never who. Each user can opt out (`receipts_visible = false`), which hides their read time from others and keeps their own unread counts. The conversation banner says that a receipt is **not an acknowledgement, acceptance or notice** under the contract (D9). Read-state export is in D8 |
| Restriction | the moderators above can mute a user in a channel or project (`chat_restriction`, reason required, audited). In a contract channel only an administrator who is a party to that contract can mute or tombstone there. A restricted user can still read |
| Bidirectional-control characters | bodies containing the embedding and override characters U+202A to U+202E are rejected (`422 VALIDATION_FAILED`). Isolates (U+2066 to U+2069) and the marks LRM and RLM are allowed. This stops a message from visually reordering text such as a figure or a file name |
| Link safety | no server fetch of links, host shown, no auto-rendering of images from URLs |

Audit events (ids and hashes only): `chat.conversation_created`, `chat.member_added`, `chat.member_removed`, `chat.reach_flag_changed` (the one name for a contract reach flag or a project profile change), `chat.message_edited`, `chat.message_deleted`, `chat.message_converted`, `chat.blocked`, `chat.reported`, `chat.restricted`, `chat.hold_placed`, `chat.hold_lifted`, `chat.exported`, and `chat.reach_denied` for DM creation denials (rate-limited per user so denials cannot flood the log). **Individual sends are not audit events.** They are high-volume, and every message is already an append-only, hash-chained row. Instead the module writes `chat.chain_anchored` hourly per conversation that had new messages, carrying the conversation id, the last `seq` and the chain head, so the chain is anchored in the audit log's own hash chain.

### D11. Arabic, English and right-to-left text

- Bodies are stored as NFC text exactly as typed, with no digit conversion and no stripping other than D10. Search normalises (ADR-0016) without changing storage.
- **Rendering.** Each paragraph of a message is rendered with `dir="auto"` (the first strong character decides, per the Unicode Bidirectional Algorithm, UAX #9), so a mostly Arabic message with an English reference number reads correctly. Sender names, reference numbers (`RFI-0012`), file names and mentions are wrapped in `<bdi>`, and codes are forced left-to-right runs, so a number does not jump to the wrong end of a line. The composer defaults to automatic direction with a manual toggle. The chat layout mirrors with the app locale (logical CSS properties). On mobile the equivalent React Native text direction and the `writingDirection` style are used, and their behaviour on both platforms is UNVERIFIED and is a slice-1 check on real devices.
- Fixtures in the test plan include pure Arabic, pure English, mixed, numerals in both scripts, URLs inside Arabic text, and the rejected override characters.

### D12. Mobile and offline: queued sends and idempotency

- **Idempotency uses the platform store, not a chat-private scheme.** Every unsafe chat route takes the `Idempotency-Key` header and the platform's idempotency store (Standards §8, leader ruling R6) keys it by **(`tenant_id`, tenant `user_id`, key)**, with a **fingerprint of the method, the route template and the body hash**. Only `2xx` responses are stored. The order is fixed: **authenticate, authorise, replay, then state checks**, so a replay never returns a response to a caller who is no longer allowed to see it. A repeat with the same fingerprint returns the stored response, with the same `seq`, so a retry after a lost response can never post twice. A repeat with a different fingerprint is `422 IDEMPOTENCY_KEY_REUSED`. A request that finds the same key still in flight waits for a bounded `lock_timeout` and then returns `409 IDEMPOTENCY_IN_PROGRESS`. The client's `clientMsgId` (UUID v4) stays in the payload **for ordering and local de-duplication only**, stored on the message as `client_msg_id` for the offline queue, with no uniqueness role.
- **Offline queue.** The mobile client keeps unsent messages in a local store in encrypted storage, sends them in order, and retries transient failures with backoff. A message waits for at most 72 hours (product default), then becomes "not sent" and is **not** sent automatically, so a stale message never appears days later by surprise. A permanent failure (`404`, `422` including `CONVERSATION_READ_ONLY` and `IDEMPOTENCY_KEY_REUSED`, and `409 STALE_VERSION`) stops that message and shows why in plain words.
- **Time.** The server's `created_at` orders messages. The device's `client_created_at` is stored untrusted, clamped to the server time, and shown as "written 14:02, delivered 09:10" when it differs by more than 5 minutes. A late message is never displayed as if it had been sent earlier.
- **Attachments offline** upload when the connection returns, through the ADR-0007 presigned flow, and the message is sent after the file is confirmed. A message with attachments is therefore queued as one unit.
- **Resync** uses the cursor of D5. A client that has been offline long enough for the cursor to be older than the synchronisation window gets a `resync` response and refetches conversation heads, never a partial gap.

### D13. Permissions and catalogue entries (proposals for spec 01 section 3.3)

| Resource | Actions | Scope notes |
| --- | --- | --- |
| `chat_dm` | `view`, `create` | Project-scoped. Needs A1. The reach rule of D4 adds to it, it is not an ABAC condition on it |
| `chat_channel` | `view`, `create`, `admin` | `admin` configures the project reach profile (`off` or `linked`) and channel rules and moderates. The contract reach flags of D4 rule 6 are set by a `chat_channel:admin` of the **main contractor's participant**, not of the host |
| `chat_message` | `create`, `edit`, `delete`, `export` | `edit` and `delete` apply to own messages inside the windows of D8. `export` is two-person (D8) |
| `chat_hold` | `admin` | Tenant legal or project administrator |
| `chat_export_grant_create` (a registered function, not a permission) | only called by the export job after the dual approval | The policy function for export grants (D8). The leader accepted it as a registered definer function. It is the only way export grants are written |

Role templates grant `chat_dm` and `chat_channel:view` to site staff roles per party type. **Labourers are not users (ADR-0005) and have no chat.** A foreman is a user, so the foreman is the labourers' route to the project (L-032). Default role grants, and whether any template gets `chat_channel:create`, are for the spec 01 pass.

## Alternatives considered

### Transport

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| SSE signals plus HTTP POST (chosen) | Reuses the ADR-0015 stream and the ADR-0011 cookie. No new auth path. Stateless fan-out. Works through ingress on Render and OpenShift | No typing indicators or presence. A refetch after each signal | R1 needs reliable delivery, not typing indicators |
| WebSocket (native `ws`, or Socket.IO) | True two-way, lower per-message overhead, typing and presence | New auth path (upgrade handshake needs the cookie and an `Origin` check), sticky routing or shared fan-out, per-client connection state, no background use on iOS | Does not solve mobile background, adds a connection-state subsystem for features R1 does not need |
| Long polling only | Works everywhere | High request volume, slower delivery. ADR-0015 already has polling as a fallback | Kept as the fallback only |
| Managed real-time service (for example Ably or Pusher) | No fan-out to build | A third-party store outside our RLS and the UAE choice of each client. Per-message cost | Fails L-030 and L-031 |

### Chat engine

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| In-house on PostgreSQL (chosen) | One database, our RLS and policy service decide access, our audit and legal hold apply, no new service to install per client | We build and maintain it | The access model is the product. A foreign engine cannot evaluate our party and contract rules |
| Matrix (Synapse or Dendrite) | Federation, mature | Synapse is licensed AGPL-3.0 since 2023 (from memory, UNVERIFIED in this session), which the brief excludes. Its own room and user model duplicates ours | Licence and model mismatch |
| Rocket.Chat or Mattermost | Full product | Their own user and permission model, a second datastore (MongoDB for Rocket.Chat), enterprise features behind commercial licences (licence terms UNVERIFIED here). Embedding multi-party contract rules would mean forking | Same mismatch, plus a second store per client |
| Zulip | Apache-2.0 (UNVERIFIED here), threaded | Same model mismatch. Not designed to embed in another product's authorisation | Same |
| SaaS chat API (for example Stream or Sendbird) | Fastest to ship | Data leaves the client's chosen country. A store outside RLS | Fails L-030 and L-031 |

### Storage

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| PostgreSQL, MBR class (chosen) | One transaction with the outbox, RLS enforced, backup and residency already solved | A hot conversation serialises on its row lock. Large projects grow the table | The limit is 120 messages a minute per conversation. Partition by `created_at` if measured need appears |
| A separate message store (Cassandra, MongoDB, ScyllaDB) | Write scaling | Another stateful service per client, no RLS | Not justified by R1 volume |
| Valkey streams as the store | Fast | Not durable evidence. `noeviction` memory limit. Valkey is a signal path here, not storage | Fails evidence requirements |

### The reach rule

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Policy-evaluated profile, off by default, fail closed (chosen) | Configurable per project (`off` or `linked`), widened only by contract-scoped flags the main contractor controls, testable, one place to change when the owner decides question j | More design and tests than a constant | The owner's answer is not in yet, and the cost of the wrong default is a cross-party leak |
| Any project member may message any member | Simplest | A subcontractor can message the client, bypassing the main contractor. Directory enumeration | Breaks party boundaries |
| Hard-coded matrix in the chat module | Fast | Violates "no ad-hoc checks, single policy service" (ADR-0005) | Not auditable, drifts from the party model |
| Channels only, no DMs | Smaller | People will use WhatsApp for the one-to-one talk that matters | Does not meet L-041 |

## Consequences

- **Positive:** project talk stays on the record. Access follows the same party and contract rules as the rest of the platform. Evidence is hash-chained and can be held and exported. No new stateful service is installed per client. A switch-off project (`off`) is safe by default.
- **Negative:** a new table class (MBR) and a fourth session variable touch the ADR-0005 amendments and the fitness tests. `chat_is_member` is the second `SECURITY DEFINER` exception, accepted by the leader beside search. Record threads need four generated tables. There is no typing indicator or presence in R1. Chat is excluded from global search until ADR-0016 is amended. Dual control on cross-organisation export slows e-discovery on purpose.
- **Risk we accept:** people will type commercial figures into open channels (D6). The platform cannot prevent it. It limits who is in the room and warns.
- **Follow-ups:** the spec edits and ADR amendments in "Required changes"; owner question j; counsel questions; the implementation slices below.
- **Revisit when:** the owner decides question j; a client needs typing indicators or voice notes; message volume makes one conversation's row lock a measured bottleneck; or push in R2 needs richer, still content-free, payloads.

### Required changes

| Where | Change |
| --- | --- |
| ADR-0005 (a new amendment) | Table class **MBR** and the fourth variable `app.user_id`. The predicate. `chat_is_member` as the second registered definer exception, an addition to the rule that search is the only one (same conditions: `NOLOGIN` owner, pinned `search_path`, tenant from the setting and failing closed, booleans only, fitness entry, mutation tests). Thread tables per record class. The **`chat_contract_reach_flag` CON table** and its registered definer function `chat_set_contract_reach_flag(contract_id, flag, value)` (`contract_party` is not touched). The contract-channel siblings (R9), including `chat_export_job_con` and `chat_export_grant_con`. The registered definer functions, listed together: `chat_is_member`, `chat_export_grant_create` and `chat_set_contract_reach_flag`, beside search. Fitness rules for MBR |
| ADR-0015 (PR #59) | Add the `{"k":"c"}` signal to D3, the types `chat.dm`, `chat.channel_message`, `chat.mention` to the class table (class `activity`), `source = chat_mention` in the work-item sources, and a `chat` row in the channel-port "no body in push or email" rule |
| ADR-0016 (PR #63) | State that chat is excluded from global search in R1, and that a member attribute is a later amendment |
| ADR-0007 | A chat allow-list of file types and the `record_type = chat_message` attachment link |
| Spec 01 section 3.3 and section 8 | The catalogue entries of D13, including `chat_message:export` (two-person, D8). The sensitivity statement for chat (S1 storage). The retention default for chat messages. The legal-hold scope. Text for the "not a formal notice" line |
| Spec 01 section 3.4 and PARTIES.md | The reach link table of D4 as data keyed by party type, so a new type has no link until added |
| Threat model | New rows T-chat-1 to T-chat-12 (the table below), assigned ids by the leader |
| Specs 02, 04, 05 | `fromChatMessage` prefill in RFI, instruction request and NCR create flows, added when each module is built |
| Problem codes | `CONVERSATION_READ_ONLY` (422), `IDEMPOTENCY_KEY_REUSED` (422), `CONVERSION_AUDIENCE_MISMATCH` (422), `IDEMPOTENCY_IN_PROGRESS` (409) and `STALE_VERSION` (409), each if not already defined. `VALIDATION_FAILED` stays for input errors, including a rejected bidirectional-control character |

## Threat summary

| ID | STRIDE | Threat | Control |
| --- | --- | --- | --- |
| C-T1 | **I** | A subcontractor reads a DM between client and consultant (BOLA by conversation id) | MBR restrictive policy plus the policy service. A hidden conversation id is `404`. Isolation tests across tenants, projects, parties and conversations |
| C-T2 | **I** | Existence oracle: probing user ids through `POST /dms` or mentions | Uniform `422 REFERENCE_INVALID` with equal timing. Mentions resolve among members only |
| C-T3 | **I** | A user with commercial clearance is added to a subcontract channel | CON plus a membership rule that ignores clearance and grants. Explicit adds outside the contract's parties are rejected. Hostile fixture in the test plan |
| C-T4 | **I** | Message text leaks through a log, metric, event, push, email or the SSE stream | Ids only in events. Signal-only SSE. Content-free push and email. Redaction list and a sink-grep test |
| C-T5 | **T** | A message is edited or deleted to rewrite evidence | Append-only rows, revisions, tombstones, hash chain, hourly anchors, nightly verifier, legal hold blocks purge |
| C-T6 | **R** | A sender denies a message, or a party claims a chat message was a formal notice | Hash-chained, attributed rows with server time. The UI and the data model say chat is informal. No contractual effect (D9) |
| C-T7 | **S** | A removed or suspended user keeps sending or reading through a cached session or open stream | Per-request membership and project membership checks, the 60-second effect of R-21, stream close on revocation (ADR-0015 D3) |
| C-T8 | **S** | Spoofing through bidirectional control characters or look-alike names | Reject U+202A to U+202E, `<bdi>` isolation of names and codes, display of the organisation next to the name |
| C-T9 | **D** | Flooding by one user, or a stream and fan-out storm | Rate limits, coalesced signals, per-node stream ceiling, mention cap, new-DM caps |
| C-T10 | **T** | A malicious attachment or SVG script | ADR-0007 scan before use, narrow chat allow-list, no HTML or SVG, no server link fetch |
| C-T11 | **E** | An administrator or operator reads private conversations | No support "view as" for chat. No operator export path. Dual control for cross-organisation export, with approvers from different organisations and one member-organisation administrator (a host-only pair is refused). Moderation reports in contract channels go to contract parties only, the host sees metadata. Exports audited and notified |
| C-T12 | **I** | A hidden record's thread survives access loss | Thread visibility is `canView(record)` at read time, with hygiene consumers as a second layer |

## Test plan

Every route carries a BOLA test entry (threat T-02 control 6). Chat adds these suites. **No test is weakened to pass.**

1. **Isolation matrix** (integration, in CI with Testcontainers): two tenants, two projects, four parties. For `dm`, `channel`, `contract channel`, shared and internal `record_thread`, assert that a user outside the membership gets `404` on read and on send, an empty result in `sync`, no unread count, no search hit, and no signal. Run with `FORCE` RLS and a role that is not the owner.
2. **MBR mutation checks:** remove the restrictive policy, run the isolation matrix, and assert it fails (the review recipe's mutation check). Same for the CON predicate and for the PRV predicate on internal threads.
3. **Hostile fixture for a subcontract commercial channel.** A project with a main contract and a subcontract. Users: the client's cost consultant (holds `ipc:view` and S2 clearance), a QS of another subcontractor, the consultant's resident engineer, and the main contractor's own commercial manager who is **not** on the subcontract. None can read, post, be added, be mentioned or see the channel in `sync`. After the contract role is granted to the main contractor's QS, they can; after it is revoked, they cannot within 60 seconds. An explicit add of the cost consultant returns `422 REFERENCE_INVALID`.
4. **Reach table tests (pure, exhaustive).** One test per cell of party type by party type for each profile. The `off` profile denies all. An unknown party type, a missing link row, a policy error and a deadline overrun all deny. The contract reach flags: default false, settable only by the main contractor's chat administrator, never by the host, scoped to that contract. A record-only target never passes, a block never passes.
5. **Oracle test:** the response body, headers and latency distribution of `POST /dms` are indistinguishable for a missing user, an outside-project user, a blocked user and a denied pair.
6. **Evidence tests:** an edit creates a revision and an "edited" marker. A delete tombstones. Under a hold, the retention job purges nothing, including messages posted after the hold. A broken chain (a row altered in a test database through the migration role) is detected by the verifier. A converted message cannot be edited.
7. **Conversion tests:** convert to an RFI requires `rfi:create`, stores `source_message_ref`, links the attachments, locks the source message, notifies the author, and cannot be used to create a record the user may not create.
8. **No contractual effect:** an architecture test that the chat module has no import path to the workflow decision endpoints, and a property test that no chat operation changes an SLA timer.
9. **Export tests:** a single-organisation export by one approver works. A cross-organisation export with one approver, the same approver twice, two approvers from one organisation, or a host-only pair is refused. It passes with approvers from two organisations, one of them an administrator of a member organisation. Every export writes `chat.exported` and a notice event.
10. **Leak tests:** post a message with a sentinel string and grep logger output, metric exposition, outbox payloads, SSE frames, push and email payloads for it. Zero hits allowed.
11. **Abuse tests:** rate limits per user, per conversation and for new DMs. Mention cap. Bidi override rejection. Blocked and restricted behaviour. Infected file placeholder.
12. **Offline and idempotency tests:** the same `Idempotency-Key` twice returns one message. The same key with a different body, route or method is `422 IDEMPOTENCY_KEY_REUSED`. Two concurrent sends with one key give one `2xx` and one `409 IDEMPOTENCY_IN_PROGRESS` after the bounded lock timeout. A `4xx` response is not stored, so the same key can be retried after a fix. Replay happens after authentication and authorisation and before the state checks, so a replay never reveals a conversation to a user who lost access. Queue expiry at 72 hours. Late-send display. Ordering by server `seq` with out-of-order client clocks.
13. **RTL tests:** fixtures of D11 in a browser run (Playwright, with axe checks) and on device for mobile. Screenshot comparisons in English and Arabic locales.
14. **Performance:** `EXPLAIN (ANALYZE)` on `sync` and on a 50-message page under MBR RLS with a seeded 2-million-row project (spec 01 dataset). Send p95 under 300 ms. Evidence in the PR, as ADR-0005 Amendment 2 requires.
15. **Real-time loss:** stop Valkey during a conversation. Messages still arrive within the 30-second poll, nothing is lost, and signals resume after recovery. A channel above 200 members and a project above 600 messages a minute are refused.
16. **Record-thread RLS:** a thread of a CON record is unreadable, in the database, for a project member who is not a party to the contract, even with the application check removed (mutation check). A read-state row for a thread the user cannot see is refused by the policy `WITH CHECK`.
17. **Conversion audience:** converting from a contract channel to a non-CON record, or to a CON record of another contract, is refused. A DM conversion refuses submission until the author's notice exists. An attachment is not linked to a record whose audience may not view it, with `CONVERSION_AUDIENCE_MISMATCH`.
18. **Integrity:** an edit adds a revision and a chain entry. A tampered `state_mac`, a deleted revision or a reordered `chain_no` is detected. After a retention purge nulls every body, the chain and the gapless sequences still verify. The update trigger rejects any column outside its list.
19. **Viewer-resolved references:** a message with `RFI-0012` shows a link to a viewer who passes `canView` and a bare id to one who does not. The notification and the My Work mention row for a removed member are not produced.
20. **Project-scoped routes:** every chat route rejects a `projectId` or a conversation id from another project with `404`, and has a BOLA entry. Reports, blocks and restrictions are invisible to anyone but the reporter and the moderators of that class. A moderator reads the frozen copy and cannot read the conversation. In a contract channel a non-party host administrator sees metadata only. A DM report reaches the reporter's organisation administrator and the host queue with copy and metadata only.
21. **System roles and export grants:** `pm_chat_reconciler`, `pm_chat_purge` and `pm_chat_export` can run only their declared commands (the fitness test). An export job reads nothing without an unexpired grant row, and mutation tests remove the expiry and the grant check.
22. **Row version:** two administrators convert the same message with the same `If-Match`. One succeeds, the other gets `409 STALE_VERSION`. An edit or delete with a stale or missing `If-Match` is refused. The trigger rejects any change that does not raise `row_version`.
23. **CON siblings (R9):** a schema test finds no chat table with a nullable `contract_id` and a conditional policy. A contract export job, its package, its PDF, its audit and notice events, its `chat.message_posted` envelopes and its `notification_con` rows are unreadable to a project member who is not a party to the contract. The reach-flag function is refused for the wrong side, for a caller without `chat_channel:admin`, and for a host administrator.
24. **Holds:** a conversation hold and a user hold each block purge for existing and later messages, a hold placed during a running purge blocks or waits, and a hold stamps new messages at send.

## Implementation plan

Each slice is a small PR with an independent review and the mutation checks above.

| Slice | Contents | Depends on |
| --- | --- | --- |
| 1 | Schema and class MBR: tables, `app.user_id`, `chat_is_member`, fitness rules, migration, isolation tests (1 and 2). No endpoints | ADR-0005 amendment, policy service |
| 2 | Reach rule in `@pm/policy`: profile, links, overrides, exhaustive tests (4 and 5), catalogue entries | Slice 1, party model |
| 3 | Conversations and messages API: create DM, post, edit, delete, sync, read state, idempotency, hash chain and verifier, rate limits, audit events | Slices 1 and 2 |
| 4 | Real-time and notifications: the `k=c` signal, planner types, My Work mention source, preferences, content-free email | ADR-0015 slices |
| 5 | Channels, contract channels, record threads (four generated thread tables, D3a), contract reach flags, membership reconciler, hostile-fixture test (3), thread access tests | Slice 3, ADR-0014 |
| 6 | Retention, legal hold, export with dual control, anonymisation hook | Slice 3, ADR-0017, ADR-0007 |
| 7 | Web UI: conversation list, composer, RTL, informal-chat banner, convert to record, accessibility | Slices 3 to 5 |
| 8 | Mobile (R2): offline queue, push wake, foreground resync | Slice 3, ADR-0015 push channel |
| 9 | Abuse tools: blocks, reports, restrictions, administrator console, chat search | Slices 3 and 5 |

Slices 1 to 3 and 6 can start once the ADR-0005 amendment is accepted. Which release carries chat is a leader scheduling decision. The proposal is web chat in R1 (slices 1 to 7) and mobile in R2 (slice 8), consistent with push being R2.

## Candidate dependencies (no new dependency is added by this ADR)

| Name | Use | Licence |
| --- | --- | --- |
| `expo-sqlite` and `expo-secure-store` | Mobile offline queue and its key | MIT (UNVERIFIED in this session) |
| A streaming `fetch` or an event-source polyfill for React Native | SSE on mobile | To be chosen in slice 8, with licence check (no AGPL or SSPL) |

No chat engine or real-time library is added. The existing NestJS, PostgreSQL and Valkey stack is used.

## Open questions

Business questions for the owner:

- **CH-Q1 (the reach rule, owner question j).** The proposal is: people can message those they have a contract, appointment or supervision link with. The client can message the consultant and the project manager. A subcontractor can message its main contractor, not the client or the consultant directly. Is that right? The leader has ruled that a subcontractor can message the client or the consultant only if its main contractor allows it for that subcontract, and that the host cannot override that. Should anything else be opened, or should chat be limited to group channels?
- **CH-Q2 (who may read a private message in a dispute).** If a conversation has people from more than one company, should a court order or a legal hold ever let the project's host see it, and should the other companies be told when that happens? The proposal is that it needs two named administrators and the other companies are told that an export happened, not what it contained.
- **CH-Q3 (what chat is called on site).** Should the product say clearly, on every screen, that chat is informal, and that formal instructions go through a request form? The proposal says yes and cannot be switched off.
- **CH-Q4 (voice notes and photos).** Site people often send voice messages. Is voice needed in the first release, or are text and photos enough?

Technical rulings for the leader:

1. Accept the new table class MBR and the fourth variable `app.user_id` (D2). The `chat_is_member` function is already accepted as the second `SECURITY DEFINER` exception.
2. Accept the `k=c` signal and the chat notification types in ADR-0015, and chat's exclusion from global search (ADR-0016) in R1.
3. Accept "chat off until enabled" as the default, and the reach table as data.
4. Accept the retention default (same as the project's) and the 15-minute edit window.
5. Confirm that support "view as" is unavailable for chat.
6. Choose the release: web chat in R1 or R2.

Questions for counsel (UNVERIFIED, not decided here):

- Whether chat is admissible as evidence and what the UAE rules on electronic evidence require of the platform (the Federal Decree-Law on electronic transactions and trust services is UNVERIFIED and was not retrieved).
- Whether PDPL requires an early-erasure path that overrides the retention period for chat messages, given that a user delete only tombstones until retention ends.
- The FIDIC 2017 Sub-Clause 1.3 and the equivalents in the standard forms used in the UAE (FIDIC 1999 and 2017, local standard forms): whether a record raised on the platform satisfies a notice clause when the Contract Data names it.
- PDPL erasure against project records and retention (D-14 family): whether pseudonymising the author meets an erasure request.
- A floor for chat retention.
- Whether the export notice to the other organisations meets the platform's duties to its users.

## Sources and verification

Facts this ADR relies on, and how far they were verified in this session:

| Fact | Source | Status |
| --- | --- | --- |
| iOS suspends a backgrounded app soon after it leaves the foreground, and a plain WebSocket is not a permitted background service. Push plus a resync on foreground is the usual pattern | Apple Developer Forums threads 773817 and 716118, and a LiveKit community thread (all developer discussion, not Apple documentation): <https://developer.apple.com/forums/thread/773817>, <https://developer.apple.com/forums/thread/716118>, <https://community.livekit.io/t/react-native-voice-session-terminating-in-background/945> | Found by search, summarised, **not independently confirmed against Apple's documentation** |
| SSE is plain HTTP, reconnects with `Last-Event-ID`, and a heartbeat of about 15 seconds is suggested | HTML Living Standard, server-sent events: <https://html.spec.whatwg.org/multipage/server-sent-events.html> | Cited as in ADR-0015. Not re-fetched here |
| A WebSocket handshake carries an `Origin` header that the server should check | RFC 6455 section 10.2: <https://www.rfc-editor.org/rfc/rfc6455> | From knowledge, not re-fetched |
| FIDIC 2017 Sub-Clause 1.3: notices in writing, identified as a notice, signed, electronic sources listed in the Contract Data | Practitioner commentary: <https://hka.com/?p=7721>, <https://www.bclplaw.com/en-US/events-insights-news/time-bars-under-fidic-2017-are-more-notices-the-answer.html>, <https://events.development.asia/system/files/materials/2023/08/202308-key-changes-2017-fidic-red-book.pdf> | **UNVERIFIED**: commentary only. FIDIC's own text was not retrieved |
| FIDIC 1999 Sub-Clause 1.3: delivery by hand, post, courier or agreed electronic transmission | Keating Chambers note: <https://www.keatingchambers.com/wp-content/uploads/2019/01/KeatingSpringUpdate_2019_Simon-Hughes2.pdf> | **UNVERIFIED**: commentary only |
| Unicode bidirectional algorithm and the explicit embedding and override characters (U+202A to U+202E) and isolates (U+2066 to U+2069) | Unicode Standard Annex #9: <https://www.unicode.org/reports/tr9/> | From knowledge, not re-fetched |
| Licences of Matrix Synapse, Rocket.Chat, Mattermost, Zulip, `expo-sqlite` | Not checked | **UNVERIFIED**. Nothing in the decision depends on them: the chosen option adds no dependency |
| Render and OpenShift WebSocket and SSE support | Not checked against provider documentation | **UNVERIFIED**. The decision avoids needing WebSocket support |
| Retention default of 10 years after closure; PDPL and electronic-evidence rules | Spec 01 section 7 note and section 13 | Product default, **not** a statement of law, UNVERIFIED |
