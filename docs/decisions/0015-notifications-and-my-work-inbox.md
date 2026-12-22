# 0015. Build notifications and the My Work inbox as outbox consumers with signal-only real-time delivery

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session. Drafted by a worker session.

## Context

Spec 01 §5.2 defines the My Work inbox (U-04) and §5.3 the notifications hub (U-09). Both are in release R1: in-app and email in R1, push and WhatsApp Business in R2 (`docs/product/UPGRADES.md`). Every module raises notifications and publishes work items, so the shape of this subsystem is hard to change later. Three forces make it more than a mail queue:

- **It sits on the confidentiality boundary.** Email leaves the platform (threat model TB8, T-32) and a mailbox is forwardable and permanent. An in-app feed outlives the access that produced it: a user removed from a project must not keep seeing that project's records in their inbox, and a count must not reveal that a hidden record exists (threat model D-04, T-02).
- **It carries evidence-adjacent signals.** SLA reminders and escalations (U-03) are how late approvals get chased. A lost or duplicated reminder is a delivery-quality bug, but the SLA clock itself is evidence and belongs to the approval engine (ADR-0014), not to this subsystem.
- **Every extra stateful service is installed once per client (L-031).** PostgreSQL, Valkey, the API and an SMTP relay already exist per client (ADR-0004, ADR-0012). A third-party notification service or a managed real-time service would add a store outside our row-level security and outside the UAE hosting choice of each client.

Dependencies: ADR-0013 (transactional outbox, signed envelopes, per-subscription consumers with an inbox dedupe table), ADR-0014 (approval engine, `work_item` projection, SLA timers), ADR-0011 (backend-for-frontend session), ADR-0005 and its amendments (tenancy, table classes), ADR-0010 and the integration map (events E-01 to E-03).

### Requirements

| ID | Requirement | Source |
| --- | --- | --- |
| N-1 | My Work: a per-user queue of open approval steps, assigned actions, mentions and expiries. Default sort overdue first then due soonest. Filters: project, type, due, overdue, "delegated to me". Counts within 5 seconds of a change | Spec 01 §5.2, ADR-0014 Q-8, D7 |
| N-2 | A module that does not publish work items cannot appear in My Work. Engine items are written in the engine's transaction. Other modules publish `work_item.upserted` and `work_item.closed` (E-03) | G-12, ADR-0014 D7 |
| N-3 | Channels in R1: in-app and email. Push and WhatsApp in R2, behind a channel port | Spec 01 §5.3, U-09 |
| N-4 | In-app delivery within 5 seconds p95 from event to notification | Spec 01 NFR table |
| N-5 | Preferences per user, per event class and per channel. Mandatory classes (assignments, overdue, safety alerts) cannot be fully turned off. Daily digest at a chosen local time. Quiet hours default 20:00 to 06:00 local, with safety-critical alerts bypassing them | Spec 01 §5.3, AC-27 |
| N-6 | Delivery is at-least-once with one idempotency key per (recipient, event, channel). A failed email retries with backoff, then is marked failed with a cause that an administrator can see. Nothing is lost silently | Spec 01 §5.3, R-26, AC-28 |
| N-7 | Templates exist in English and Arabic with RTL, chosen by the recipient's locale. A missing Arabic string fails CI | Spec 01 R-32, BP-17.1.1 |
| N-8 | A record that becomes hidden never leaks through a notification, a count or an email | Threat model D-04, T-02, T-16, T-30 |
| N-9 | SLA reminders, breach and escalation notices are driven by ADR-0014 timers. Escalation never approves | Spec 01 §5.1, ADR-0014 D4, D5 |
| N-10 | Every tenant table has `tenant_id` and forced RLS, composite foreign keys, and a declared table class. Party scope applies | ADR-0005, leader rulings |
| N-11 | Metrics and logs carry no recipient address, subject or record content | Standards §5 |

## Decision

**Notifications and My Work are one platform module (`apps/api/src/modules/platform/notifications`) with two independent read models and one delivery pipeline. Producers never send anything: they emit outbox events (ADR-0013), a planner consumer turns each event into per-recipient notification rows, and channel dispatchers deliver them. Rows hold ids, never content. Content is fetched from the owning module's public read interface at read time (in-app) and at send time (email), after a fresh authorisation check, so a record that became hidden never leaks.** Real-time in-app delivery uses Server-Sent Events that carry signals only. The client refetches through the normal, authorised API. No stateful service is added.

```mermaid
flowchart LR
  P[Producer module or approval engine] -- same transaction --> O[(outbox, ADR-0013)]
  O -- relay, signed envelope --> Q[BullMQ on Valkey]
  Q --> PL[Planner consumer<br/>tenant transaction from envelope]
  PL -- recipients, prefs, authz --> N[(notification)]
  PL -- external channels --> D[(notification_delivery)]
  PL -- signal --> V[Valkey pub/sub]
  V --> S[SSE streams on API nodes]
  S -. signal only .-> B[Browser]
  B -- GET with cookie, ADR-0011 --> R[Read API<br/>re-authorises every read]
  T[Dispatch tick, 15 s<br/>FOR UPDATE SKIP LOCKED] --> D
  T -- authz re-check, render, send --> M[EmailTransport port, SMTP]
  M -.-> X[Bounce ingest port]
  X --> E[(email_suppression)]
  W[(work_item, ADR-0014)] --> R
```

### D1. Module boundaries and registration

- **Producers register notification types, never send.** At boot each module calls `registerNotificationType` once per type, supplying: `typeKey` (`<spec>.<event>`), `class` (D4), `urgency` (`normal` or `urgent`), `eventName` it reacts to, a Zod `paramsSchema` (S0 values only, at most 1 KB, validated at plan time), a `recipients` resolver (a pure function over the event envelope, or a call to a registered `RecipientsPort` of the owning module), a `describe` function (below) and its template ids. `params` and the `describe` result may carry the boolean `hasCost` (camelCase) on WSH-derived types, never an amount. A duplicate key, an unknown class, a template id missing in either language, or a `paramsSchema` that accepts a field marked S1 or above fails startup. A type that carries commercial facts sets `commercial: true` and must declare `recipientsFrom: contract_party` instead of a free resolver (D5). This mirrors ADR-0014's record-type registration and makes the notification catalogue enforceable, not a convention.
- **`describe(refs[])` is the content port.** It is a batch function in the owning module's public read interface (Standards §2: single entry point). Given up to 100 record refs and the viewing user it returns, for each ref, either the S0 presentation (record type label, reference number, project name, title, status, due date, deep link) or `null` when the user may not see the record. The notification module stores ids and never a copy of the title, so a renamed, closed or hidden record is always rendered from its current state. One batch call per page removes N+1 queries (Standards §11).
- **The workflow engine decides when, this module delivers.** Spec 01 §5.1 says the engine owns "notifications". This ADR reads that as: the engine owns the decision that someone must be told (the transition table in §5.1) and emits the event; the notification module owns recipients' preferences, channels, rendering and delivery. The §5.1 transition table is implemented as `NotificationType` registrations owned by the platform module.
- **No public send API in R1.** Notification rows are created only by the planner from outbox events. There is no endpoint, job or module call that takes an arbitrary recipient or body (abuse guard, D8). System mail that is not a notification (user invitation, one-time account notices) uses the same `EmailTransport` port and the same suppression and rate limits, but is owned by the tenancy module, is outside `notification_pref`, and is not part of this ADR's classes. These are the **only two callers** of `EmailTransport` besides the notification dispatcher's own send path; a fitness test fails the build if any other module imports it.

### D2. The My Work inbox (U-04)

**What it is.** A per-user projection of actionable items over the `work_item` table that ADR-0014 D7 already defines (one row per assignee, unique `(tenant_id, source, source_id)`, columns from E-03). This ADR does not add a second projection. It decides the read side, the module-sourced write side, rebuild, ordering, paging and counts.

**Write side (summary of ADR-0014 plus what this ADR adds).**

| Source | Written by | Freshness |
| --- | --- | --- |
| Engine steps (approvals, RFI responses, NCR actions, IPCs, permits, payroll) | The engine, in the same transaction as the step change. Delegation adds a row with `via = delegation`. Breach sets `overdue` in the same transaction as the `workflow.sla_breached` event | Exact and immediate |
| Other modules (snags, meeting actions, mentions, licence expiries) | The module emits `work_item.upserted` or `work_item.closed` through its own outbox. A consumer upserts on `(tenant_id, source, source_id)` with a monotonic `source_version`, so late or duplicate events never move a row backwards. A close at a higher version is never reopened by a lower one | Outbox delay, which meets the 5-second target at p95 under N-1 |
| Overdue for module-sourced items | A sweeper every 60 seconds sets `overdue = true` where `due_at < now()` and the row is open and not engine-sourced, using the partial index `(due_at) WHERE NOT overdue AND status = 'open'`, and emits `work_item.overdue` (new, see Required changes) so the mandatory overdue notification fires. Engine items are never touched by the sweeper because the engine owns their business-time clocks | Within about a minute |

`due_at` is a UTC instant. A calendar date shown in a row is rendered in Asia/Dubai at the edge.

**Rebuild and reconciliation.** A projection that can only be built by replaying events cannot be repaired when an event was lost, quarantined or mis-handled. Two paths exist:

- **Engine-sourced rows** are rebuilt from the authoritative engine tables (`workflow_step`, `workflow_step_assignee`, `workflow_delegation`) by one idempotent SQL function per tenant. No module data is needed.
- **Module-sourced rows** are rebuilt through a `WorkItemSource` port that each module registers beside its record types (the G-12 registration, extended): `listOpenAssignments(tx, {afterId, limit})` returns the module's currently open assignments as `work_item` payloads, paged by keyset, limit at most 500. The rebuild upserts what the module lists and closes any open row of that source the module no longer lists. A module that cannot list its open assignments cannot publish work items.
- **Triggers.** An administrator with `notification_admin:manage` starts a tenant rebuild (`POST /v1/admin/my-work/rebuild`, `Idempotency-Key` required, one run per tenant at a time). A nightly reconcile runs the same code in **compare mode**: it writes nothing, counts rows that would be added, closed or changed per source, and exports the count as the metric `mywork_drift_rows_total{source,kind}`. A non-zero drift pages the owning module's team, because it means an event path is losing data. Rebuild runs are recorded in `work_item_rebuild_run` with counts, no content.
- A rebuild takes the same per-row version rules as live events, so running it while events flow is safe.

**Read side.** `GET /v1/me/work-items` (permission `my_work:read`, named in ADR-0014).

- **Ordering.** `overdue DESC, due_at ASC NULLS LAST, work_item_id ASC`. A work item with no due date sorts after dated ones.
- **Paging.** Keyset, never offset (Standards §9). `limit` defaults to 50, hard maximum 100. The `cursor` is opaque (base64url of the last sort tuple), signed with the platform's HMAC key from the key port and bound to the user and tenant, so a cursor cannot be forged or replayed across users. A malformed or foreign cursor returns `400 VALIDATION_FAILED`. Because `overdue` can flip between two page fetches, an item can move from a later page to the first page and then be seen again, or move earlier than the cursor and be missed on this scroll. This is accepted for a queue that is re-sorted by definition; the counts and a pull-to-refresh are the correction, and the UI documents it.
- **Filters.** `project`, `type` (template key or `source`), `overdue`, `due_before`, `delegated=true` (rows with `via = delegation`). All filters are allow-listed (Standards §9).
- **Authorisation at read time.** The query runs inside the tenant transaction with the party-scope variables set (RLS, ADR-0005), restricted to `assignee = current user`. After the query, the page's record refs go to `@pm/policy` as one batch `canView(actor, refs[])` call. Rows the policy denies are **omitted from the page**, not shown masked, and a background effect (below) closes them. The page can therefore return fewer than `limit` rows while `next_cursor` is still present. Clients must follow `next_cursor`, not row count.
- **Visibility changes without waiting for a read.** The consumers of E-07 (`participant.status_changed`), role and ABAC changes (spec 01 R-21, effective within 60 seconds), project status changes (E-08) and record moves close or hide affected rows (`status = 'hidden'`, kept for audit of the projection, excluded from every query). This is hygiene and performance. It is not the control: the read-time policy check is.
- **What a row contains.** Only what ADR-0014 D7 and E-03 list: ids, `record_type`, `title` (S0), dates, `location`, `via`, `ball_in_court_since`. A module's work-item presentation is validated at registration to use S0 fields only. A title that would carry S1 or above is a registration error, not a runtime filter.
- **Bulk actions** are only those spec 01 §5.2 allows: acknowledge (this ADR, below) and delegate (ADR-0014 endpoints). Acknowledging records that the user has seen the item; it does not remove it. It writes `work_item_ack` (a separate user-state table, so the projection's writers never contend with user clicks). `POST /v1/me/work-items/acknowledge` takes at most 100 ids; an id the user cannot see is `422 REFERENCE_INVALID` for the whole request, so the endpoint is not an existence oracle.

**Counts that never reveal hidden records.** `GET /v1/me/work-items/counts` returns `{open, overdue, delegated}`, each as an integer capped at 99 with a flag `capped: true` beyond it. The query selects at most 100 candidate rows per count, applies the same batch `canView`, and counts the survivors. A count is therefore computed on exactly the set the user could list, never on raw table cardinality, so an unseen record cannot raise a badge. The cap bounds the policy work per request and is a product default (a badge showing "99+" needs no more). **Stated limit:** 100 candidates are taken in sort order and then filtered. A user with more than 100 hidden items ahead of the visible ones in sort order can therefore see an undercount, because the visible items fall beyond the candidate window. The count is never an overcount, which is the property that matters for secrecy. A visibility flag kept by the consumers is the remedy if this appears in practice (Revisit when). There are no per-project or per-type facet counts in R1: a facet count over a larger set would need a policy check per row. If facets are needed later, they must be computed on the capped, checked set or from a policy-aware aggregate defined in a new ADR. Counts are an indexed query plus one policy batch, so they meet the 5-second target by construction. No cache is used in R1 (a cache would need the policy invalidation story first; measure before adding one, Standards §11).

### D3. Channels, and the real-time choice

**R1 channels.** In-app and email. A **channel port** defines the contract so that push (mobile, R2), WhatsApp Business (R2) and SMS (later) are additions, not rewrites:

```text
interface DeliveryChannel {
  readonly channel: 'email' | 'push' | 'whatsapp' | 'sms'
  // Pure rendering is separate (D6). send() does the network call and classifies the result.
  send(message: RenderedMessage, ctx: { deliveryId; idempotencyKey; deadline }): Promise<SendResult>
}
type SendResult =
  | { kind: 'accepted'; providerMessageId?: string }
  | { kind: 'transient'; code: string }      // retry with backoff
  | { kind: 'permanent'; code: string; suppress: boolean }
```

In-app is not a `DeliveryChannel`: the `notification` row is the delivery. A channel is enabled for a type by registry data, so adding push is a new adapter plus a new template set.

**Real-time in-app delivery: Server-Sent Events carrying signals only.**

- **Why SSE.** The flow is server to client only. SSE is a plain HTTP `GET`, so the BFF's `__Host-pm_sid` cookie (ADR-0011 D3) authenticates it with no token in the URL and no new auth path. `EventSource` reconnects by itself and resends `Last-Event-ID` (HTML Standard, server-sent events). The ADR-0011 CSRF guard applies to unsafe methods only, and the API emits no CORS headers for cookie routes, so a cross-origin page cannot read the stream.
- **Signal only.** The stream carries `{"k":"n"}` (notifications changed) or `{"k":"w"}` (work items changed) and a heartbeat comment line. It never carries titles, counts or ids. On a signal the client calls the read API, which re-authorises every row (D5). A leaked or logged stream therefore contains nothing, and a record hidden a moment ago is never pushed.
- **Fan-out.** The planner and the work-item writers publish a signal to a Valkey pub/sub channel per user (`pm:{tenantId}:{userId}:feed`). Each API node subscribes for its connected users. Pub/sub is fire and forget by design, so the **source of truth is PostgreSQL**; a lost signal is repaired by the client's 60-second safety refetch of the counts while the stream is open and by a full refetch on every (re)connect. The server sends no replay buffer and ignores `Last-Event-ID` beyond emitting one `resync` signal on connect. This keeps the stream stateless and horizontally scalable.
- **Coalescing and bounds.** At most one signal per second per connection and kind (a burst of 200 events becomes one refetch). At most 5 concurrent streams per user (the ADR-0011 session cap is 5), evicting the oldest. A per-node connection ceiling from configuration, with `503 Retry-After` beyond it. The web client keeps one stream per browser by electing a leader tab through `BroadcastChannel` and relaying to other tabs, because HTTP/1.x browsers allow six connections per domain across all tabs and the SSE limit is "won't fix" in Chrome and Firefox (MDN). Under HTTP/2 the default is 100 streams (MDN). The edge must therefore negotiate HTTP/2 (an ADR-0012 and Helm chart requirement, recorded as a follow-up) and the client falls back to polling, below, if the stream cannot be kept.
- **Session binding.** A stream lives at most 10 minutes (product default) and the server then closes it, which forces a reconnect and a fresh session check. A heartbeat comment every 15 seconds (the HTML Standard suggests about 15 seconds to survive proxies that drop idle connections) checks that the session still exists, using a session read that **does not extend the idle timeout**. An open stream must not keep a session alive past ADR-0011 D5's idle limit. A server-side logout or revocation (ADR-0011) publishes to a session channel and closes the stream within 5 seconds. Responses carry `Cache-Control: no-store` and `X-Accel-Buffering: no`.
- **Polling fallback.** If `EventSource` errors repeatedly, or the edge blocks it, the client polls `GET /v1/me/notifications/unread-count` and `GET /v1/me/work-items/counts` every 30 seconds with `ETag` and `If-None-Match`. This is the same read API, so there is one authorisation path. Polling alone would meet N-4 only at a cost: at an assumed 5,000 concurrent users and a 5-second interval it is about 1,000 requests per second of policy-checked reads, against near zero for signals. The assumption is a planning figure to be replaced by a measurement in slice 4.
- **Valkey outage.** Signals stop; clients see no events, notice at the next safety refetch (at most 60 seconds) and, after two failed refetches, drop to polling. Nothing is lost because rows are in PostgreSQL.

### D4. Notification classes, preferences, quiet hours and digests

**Classes.** Each registered type belongs to one class. Classes decide defaults and what the user may change.

| Class | Examples | In-app | Email | Quiet hours | Digest | User may disable |
| --- | --- | --- | --- | --- | --- | --- |
| `safety_critical` | Incident, permit breach, stop-work | Locked on | Locked on | Bypass | Never | No channel |
| `assignment` | Step opened, task assigned, reassigned to you | Locked on | Default on | Defer | Never | Email only |
| `deadline` | SLA reminder, overdue, escalation to a target, unassignable step to the tenant admin | Locked on | Default on | Defer, except `escalation` marked urgent by the template | Never | Email only |
| `outcome` | Decision recorded, record closed, returned to you | Default on | Default on | Defer | Allowed | Yes |
| `activity` | Mention, comment on a record you follow, FYI | Default on | Default off | Defer | Allowed | Yes |

- **Mandatory means in-app is locked.** Spec 01 says mandatory classes "cannot be fully turned off". R1 reads that as: the in-app channel of `assignment`, `deadline` and `safety_critical` can never be disabled, and email can be disabled for `assignment` and `deadline` only while in-app stays on. `safety_critical` keeps both. A request to disable a locked channel returns `422 MANDATORY_CLASS_LOCKED`. Locked flags are code, not data, so a tenant cannot unlock them. A tenant administrator can lock additional channels on for a tenant (`notification_tenant_policy`).
- **Resolution order** for whether to send a channel: locked by class, then tenant policy, then the user's `notification_preference`, then the type default. The result and the reason are written on the delivery row (`decided_by`) so "why did or did not I get this" can be answered from the database.
- **Quiet hours.** Per user, a wall-clock window in the user's IANA time zone (default Asia/Dubai, product default 20:00 to 06:00). Quiet hours defer **interruptive** channels (email now, push later). The in-app row is still created at once and shown in the feed, but the stream signal is suppressed (no live badge animation, no toast) until the window ends. This clarifies spec 01 AC-27, which says "deferred" without saying whether the feed item itself is hidden; hiding a mandatory item from the feed would break the lock above (see Required changes). A deferred delivery gets `not_before` equal to the next window end. Time arithmetic uses the zone database (an IANA-zone-aware date library), never a fixed offset, even though the UAE does not observe daylight saving, because users may set other zones.
- **Digest.** Optional, daily, at a chosen local time. It covers `outcome` and `activity` notifications the user chose to digest, since the user's watermark (`last_notification_seq`). It lists S0 items only (type label, reference number, project, due date, deep link), re-authorised at send time (D5), and it is skipped when nothing remains after authorisation. A digest job per tenant claims due `notification_digest_state` rows with `FOR UPDATE SKIP LOCKED` in batches and uses the same send path. A digest email is itself one delivery with the idempotency key `(tenant, user, 'digest', local_date)`.
- **Grouping.** Within a 5-minute window, optional-class notifications on one record from the same actor-independent type are coalesced: in the feed by a `group_key` (the record ref), in email by holding the first email for the window (`not_before = created_at + 5 min`) so later rows merge into one message. Mandatory and urgent classes are never held or merged.

**SLA reminders and escalations (U-03).** ADR-0014 owns the clocks (D4) and the timer rows. This subsystem owns none: it reacts to events. ADR-0014's tick fires `reminder`, `breach` and `escalation_n` timers and commits the state change, the audit entry and the outbox event together. ADR-0014 names `workflow.sla_breached` (E-02) but no event for a reminder or for the second and later escalation levels. This ADR requires two additions to the catalogue (Required changes): `workflow.reminder_due {step_id, due_at, offset}` and `workflow.escalated {step_id, level, target}`. The notification types then are: reminder to the assignee (`deadline`), breach to the assignee, the ball-in-court owner and the first escalation target, and each further target at the template's interval. A reminder for a step that is no longer open is suppressed at send time (D5). **Escalation never changes the assignee and never approves**; a notification only tells the target, who must hold `approval_step:reassign` to act (ADR-0014 D5).

### D5. Authorisation at plan time, send time and read time

A notification is a copy of a fact, and the fact can change between the event and the moment someone looks. Three independent checks protect it, so no single bug leaks.

| Moment | Check | If it fails |
| --- | --- | --- |
| **Plan time** (planner consumer) | The recipient is an active member of the tenant (and, for project records, of the project). `canView(recipient, recordRef)` through `@pm/policy`. The type's own permission, if any | No notification row for an unauthorised recipient. Counter `notification_suppressed_total{reason="authz_denied"}`. For a mandatory class the engine or owner module is told by metric and log, because it means a template or assignee-rule error (an assignee who cannot see the record) |
| **Send time** (dispatcher, before rendering any email) | The recipient is still active and not suspended. `canView` again, on current state. For `assignment`, `deadline` and `escalation` types the work item is still open | Delivery becomes `suppressed` with a reason (`authz_denied`, `inactive_recipient`, `stale_work`). The email is never rendered. If the check itself errors (policy service down) the delivery is **retried**, never sent and never dropped (fail closed) |
| **Read time** (feed, unread count, My Work, digest build) | Batch `canView` on the page, `describe` returns `null` for hidden records | The row is omitted from the page and from the count. Opening a hidden record's deep link returns `404 NOT_FOUND` from the owning module, per the leader's error rules |

**Contract-scoped money (owner ruling L-039, table class CON in ADR-0005 Amendment 4, sections 4 and 4a to 4c, PR #62, not yet on `main`).** An item about a subcontract's money is invisible to the consultant and the client, while site status stays visible. Every control above must apply the CON class, not only the WSH, GRT and PRV rules:

- The batch `canView`, `describe`, the recipient resolvers, the counts, My Work and the digests all go through `@pm/policy`, which applies the CON rule. This ADR adds no second rule and no shortcut around it.
- The planner never creates a row for a recipient who cannot see the record. The same holds for work items written for module-sourced items: the consumer applies `canView` before upsert.
- **Commercial types are constrained by construction, not by inspection.** A resolver is a function, so a static check cannot prove what it returns. A type that carries commercial facts sets `commercial: true` and may declare only `recipientsFrom: contract_party`: its recipients are the members of the record's own `contract_id` (the contract-party membership of Amendment 4). The registry rejects any other resolver on a commercial type. At startup, each commercial type's resolver also runs against a **fixture subcontract** in which a consultant and a client are present on the project as **non-members of the contract**, and **startup fails if either is returned**. The rule is "never a non-member of that contract", not "never a consultant or client": an `engineer`, `pmc` or `pqs` can legitimately be a member of a main contract and then receives the notice. A commercial type's `params` and template carry no amount in any row (amounts are S2).
- **Split pattern (Amendment 4, 4a and 4b).** A commercial event that also matters to the site, such as a subcontractor delay, is two facts. The **WSH** fact (site status, the delay) reaches the consultant and the client. The **CON** fact (the money) reaches only contract members. The notification, the work item and the digest line for the WSH fact are built **from the WSH row only**: they carry no CON row id, at most a bare `has_cost` flag, never an amount, and never a deep link that would return `404` for that reader. The commercial notice for contract members is a separate notification type.
- **Aggregates are computed per contract, then filtered.** A digest total or a money badge in My Work is computed over each contract's rows separately and only the contracts the reader belongs to are summed. A total is never computed over all contracts and then reduced.
- **Each notification type writes to exactly one table.** A type is registered as either commercial (`notification_con`) or not (`notification`), never both. A type registered for both fails startup. This keeps one class per row source and lets the table policy, not the code path, decide who can read it.
- **Private staff documents (PRV, S3 data) follow the owner-organisation rule.** A notification about a staff document (visa, Emirates ID, labour card, work permit expiry and the like) declares `recipientsFrom: owner_org`: its recipients are only the named holders of a staff-document role in the **owning organisation** of the record (for a PRO case, the employer's named PRO contact, never any other party, host, consultant or client). A fixture check at startup runs the resolver against a fixture project with other parties present and fails startup if any non-owner is returned. Events about PRV staff documents carry **ids only** (no document type, number, holder name or date) and are consumed only by owner-organisation-scoped consumers.
- **The staff-documents module owns the expiry scan.** Scanning for expiring documents, deciding thresholds and emitting the event is the staff-documents module's job (it can read its own PRV rows). The notification planner only plans and sends from the event it receives; it never reads staff-document tables and never computes expiry.
- **Events about CON records are CON.** An outbox event about a CON record, and its envelope, carries ids and status only (ADR-0013 thin events) and is consumed only by `contract_party`-scoped consumers. A commercial notification type subscribes only through `recipientsFrom: contract_party`; the planner for commercial types runs as such a consumer and writes only `notification_con` and `notification_delivery_con`.
- **Work items follow the same split (requirement on ADR-0014).** A work item raised from a CON record is a `work_item_con` sibling with `contract_id NOT NULL`, matching the `facts_public` and `facts_commercial` split in ADR-0014 (PR #43). The engine writes the WSH-derived work item (no contract id, at most `hasCost`) and, separately, the `work_item_con` row for contract members. My Work reads both through a `security_invoker` `UNION ALL` view. This ADR cannot change ADR-0014; the requirement is listed under Required spec changes.
- **Later removal.** When `remove_contract_party` removes a member, existing rows for that person are covered by the read-time `canView` check (feed, count, My Work, digest) and by the send-time check, with no admin bypass, and the CON table policy hides the row from any query, including a path no one remembered to guard. A test removes a member after a notification exists and asserts the row vanishes from every read path, the SSE-triggered refetch and the unread count, and a second test reads `notification_con` directly as the former member and gets zero rows.
- **Mandatory classes obey CON at plan time.** A `deadline` or `assignment` notification on a commercial record is still not created for a non-member; mandatory means the user cannot mute it, not that it overrides visibility.
- **Hostile-fixture test:** a subcontract payment application raised by a contractor must produce no notification, no work item, no count increment and no digest line for a consultant or a client user, on every path (feed, My Work, counts, SSE signal, email, digest), while the WSH site-status (delay) event on the same subcontract still reaches them with no CON row id and no amount, and a member removed through `remove_contract_party` loses the row on every read path.
- The policy dependency is listed under Required spec changes.

Notes:

- **Content is current, not historic.** Because only ids and S0 `params` are stored and `describe` runs at read and send time, a record that was renamed, re-classified or hidden after the event is rendered from its present state. There is nothing stale to leak from the notification tables, and nothing personal to purge beyond the recipient reference.
- **Tenant context comes from the signed envelope** (ADR-0013). The planner and dispatcher bind `app.tenant_id` and the party variables from the envelope and the recipient's membership, never from a job payload field the producer could forge (threat model T-16 confused deputy). An envelope whose signature fails is quarantined by ADR-0013's mechanism.
- **Per-user access inside an organisation is repository-enforced.** RLS variables carry tenant, project and party organisation (ADR-0005), not the user. Every query on `notification`, `notification_delivery` and `work_item_ack` takes a mandatory `recipient_user_id` from the authenticated principal, and a generated test per route (the ST-05 pattern) proves that another user of the same organisation gets `404`. Adding an `app.user_id` variable to the RLS predicate is a candidate follow-up for the ADR-0005 owner.
- **Email recipient address** is read at send time from the tenant's `user` row (class TEN, ADR-0005), so an address change or a user removal takes effect before the next send and no address is copied into notification tables.

### D6. Templates, localisation and content limits

- **Rendering is server-side, in the dispatcher, after the send-time check.** A template is a typed function from `{type, params, describe-result, locale, user settings}` to `{subject, preheader, blocks[], text}`; a single audited HTML layout (table-based, inline CSS) turns blocks into HTML, and the plain-text alternative is generated from the same blocks. All interpolation is HTML-escaped by construction (no raw-HTML escape hatch). Tenants cannot edit templates in R1: tenant-controlled HTML in a message that carries the platform's sender domain is a phishing and injection surface, and tenant branding is a later, separate decision.
- **Messages live in ICU MessageFormat catalogues** shared with the web app's i18n (one source per string, EN and AR). Plurals use CLDR rules, and Arabic has six cardinal categories (zero, one, two, few, many, other; CLDR language plural rules), so a template must not use an English one/other pair. CI fails when a key exists in one language only (spec 01 R-32) and when a message uses a plural argument without all categories the locale defines.
- **Locale.** The recipient's `user.locale`, else the tenant default locale. One language per message in R1. (Spec 01 calls the templates "bilingual": both languages exist, and the recipient's language is chosen.)
- **RTL and bidirectional text.** An Arabic message sets `<html lang="ar" dir="rtl">`. Latin reference numbers, project codes and links are wrapped in `<bdi>` (and in Unicode isolates, U+2066 to U+2069, in the plain-text and subject lines) so that "RFI-0042" does not reorder inside Arabic text. Layout uses logical alignment, not hard-coded left and right.
- **Dates and numbers.** Times are UTC instants, shown in the recipient's zone (default Asia/Dubai) with the zone abbreviation. Calendar dates are Asia/Dubai dates. Formatting uses `Intl` with the recipient's locale. Digit shape is a user setting `digits` (`latn` or `arab`), default `latn`, because reference numbers, drawing numbers and quantities on UAE sites are written in Western digits. CLDR's default numbering system for `ar-AE` is **UNVERIFIED** for the current release (an older CLDR copy of `ar_AE` shows `arab`; Maghreb locales default to `latn`), so the code sets the numbering system explicitly (`-u-nu-latn` or `-u-nu-arab`) and never relies on the runtime default. A golden test checks the output in Node of the pinned version.
- **Content limit (data classes).** An email contains: type label, reference number, project name, due date and status (all S0), and a deep link. **S1 content never goes in an email in R1**, which is stricter than the ceiling of S1 in the brief, because an email is forwardable, retained by third parties and outside our access control (T-32). Record titles are S0 by the field classes in spec 01 §3.5 but are free text users type, so they are **off by default** and appear only when the tenant sets `notifications.email_include_title` (truncated to 80 characters). **Staff-document notices (S3 data) are link-only**: the email carries no document type, no document number and no expiry date, only a generic "you have an item that needs attention" line and the deep link; the facts appear in the app after sign-in and authorisation. No comment text, no attachment names, no person names other than the recipient's greeting, no amounts, no S2 to S4 ever, in any channel's push or email. A unit test renders every registered template with a hostile fixture (S1 to S4 markers in every field) and fails if a marker appears.
- **Links.** Every link is built from the configured `APP_BASE_URL`, never from a request host header (host-header injection), and contains only the opaque record id. No login token, magic link, single-use secret or tracking pixel is ever in an email, and no remote images are loaded. A click is a cross-site top-level navigation that carries no session cookie (ADR-0011 D3 explicitly covers deep links from emails): the web app loads, finds no session, and runs the sign-in flow with a validated return path, which ADR-0011 owns.
- **Headers.** Non-mandatory classes (`outcome`, `activity`, digest) carry `List-Unsubscribe` with an HTTPS URI and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). The relay or provider must DKIM-sign both headers, or receivers will not offer one-click. The URI holds an HMAC-signed token for `(tenant, user, class, channel)` with a 60-day expiry, so the endpoint needs no cookie and takes no other input (RFC 8058 forbids context in the POST). It accepts the one-click POST only, never redirects (RFC 8058 warns that redirects break), returns the same `200` for valid, expired and forged tokens (no oracle), is rate-limited per IP, and disables only that class's email for that user. It cannot touch a locked class. Transactional mandatory mail carries no unsubscribe header.

### D7. Delivery: idempotency, retries, bounces, rate limits and the abuse guard

**Idempotency.** The planner inserts with `ON CONFLICT DO NOTHING`:

- `notification`: unique `(tenant_id, recipient_user_id, event_id)`. If one event reaches the same recipient for several reasons (assignee and ball-in-court owner, say) the reasons are merged into `reasons[]` and the highest-priority class wins.
- `notification_delivery`: unique `idempotency_key` = SHA-256 of `tenant_id | recipient_user_id | event_id | channel`. This is the spec's key per (recipient, event, channel) (R-26).
- ADR-0013's inbox dedupe table stops a redelivered event from running the planner twice, and the unique keys are the backstop if it does.

**Dispatch.** A BullMQ repeatable tick (15 seconds, product default, a smaller interval than the SLA tick because email latency is user-visible) claims rows with `status IN ('pending','deferred') AND next_attempt_at <= now()` using `FOR UPDATE SKIP LOCKED`, in batches of at most 50, sets `status = 'sending'` and `claimed_at`, and **commits before any network call** (Standards §8: no network calls inside a transaction). It then runs the send-time check, renders, calls the channel with an explicit deadline (connect 10 s, total 30 s, product defaults), and records the result in a second short transaction. A row left `sending` longer than 10 minutes (a crashed worker) is reclaimed. Postgres is the queue of record, so a Valkey loss delays signals and ticks but never loses a delivery, the same reasoning ADR-0014 applies to timers.

**At-least-once, said plainly.** SMTP has no idempotency token. If a worker crashes after the relay accepted a message and before the result is recorded, the reclaimed row is sent again and the user may get a duplicate. The message carries a stable `Message-ID` derived from the idempotency key so a relay or a mail client may fold the duplicate (whether a given relay does so is **UNVERIFIED**). For a mandatory notification a duplicate is preferred to a loss. The window is the length of one SMTP call and is measured by a metric (`notification_reclaimed_total`).

**Retries.** Only transient failures retry (Standards §4). SMTP reply classes are used as defined: 4yz is a transient negative completion and 5yz a permanent one (RFC 5321 §4.2.1), and the enhanced status code `class.subject.detail` refines them, with class 4 "persistent transient failure" and class 5 "permanent failure" (RFC 3463). Schedule: attempt 1 now, then after 1 minute, 5 minutes, 30 minutes, 2 hours and 6 hours, each with **full jitter** (a uniform random wait between zero and the interval, capped at the interval), so six attempts over about 9 hours at most (product defaults). After the last attempt the delivery is `failed`, visible to administrators (AC-28), counted, and the event `notification.delivery_failed` is published for the admin digest. An in-app notification already exists for every mandatory class, so a failed email is never a lost assignment. Never retry on a permanent code.

**Bounces and suppression.**

| Signal | How it arrives | Effect |
| --- | --- | --- |
| Synchronous `5.1.x` (bad destination mailbox, RFC 3463 5.1.1) | SMTP reply | Delivery `failed`, address suppressed (`hard_bounce`) |
| Synchronous `5.7.x` or `5.4.x` (policy, our reputation or routing) | SMTP reply | Delivery `failed`, **recipient not suppressed**, alarm `notification_sender_rejected_total` (the fault is ours or the relay's, not the mailbox's) |
| Synchronous `4.x.x` | SMTP reply | Retry per schedule. Five consecutive soft failures for one address across deliveries in 7 days suppress it for 72 hours (`soft_bounce_streak`) |
| Asynchronous bounce (a DSN, RFC 3464, after the relay accepted) | `BounceIngest` port. The envelope return path carries a signed delivery id (variable envelope return path, a convention rather than an RFC) so a bounce maps to a delivery without trusting the bounce body's text | Same rules as the synchronous codes |
| Spam complaint (feedback loop) | `BounceIngest` port, where the relay offers one | Suppress (`complaint`) |

Suppression is stored per tenant and per address as a **keyed hash** (`HMAC-SHA-256` of the lower-cased address under a per-tenant key from the key port), never the address, so the table holds no personal data and a database dump cannot be turned into an address list. There is no global suppression table (ADR-0005 allows three global tables, all taken). The same mailbox bouncing for two tenants is learned twice, an accepted cost. A suppressed address still receives the in-app notification. The administrator sees "email undeliverable" against the user, and a tenant administrator with `notification_admin:manage` can clear a suppression (audited), or it clears itself when the user changes the address and verifies it. The R1 slice ships the synchronous path and the port. The asynchronous adapter depends on the deployment's relay (ADR-0012: SMTP) and is chosen per deployment target. The library used to parse DSNs is **UNVERIFIED** and is chosen in slice 11 with licence and maintenance checked.

**Rate limits and the abuse guard.** Three layers, all fail-closed (a limit that cannot be evaluated defers, it never sends unbounded).

| Layer | Default (product, configurable per tenant within platform ceilings) | On exceed |
| --- | --- | --- |
| Per tenant email budget | Token bucket in Valkey, 1,000 emails per hour, burst 200 | Deliveries defer to the next refill; metric and a tenant admin notice. Valkey unavailable also defers |
| Per recipient | At most 20 emails per hour for optional classes, counted in PostgreSQL over `(tenant_id, recipient, created_at)`; mandatory classes at most 60 per hour | Optional: rolled into the next digest. Mandatory beyond 60: in-app only, alert raised (it means a loop) |
| Per deployment outbound | Configured send rate of the SMTP relay | Dispatcher paces itself, never overruns the relay's own limit |
| **Storm breaker** | More than 2,000 notification rows planned for one tenant in 60 seconds (a bulk import, a mass reassignment, a bug) | Optional classes switch to digest for 15 minutes, mandatory classes keep flowing under the per-recipient cap, `notification_storm_total` increments and the platform operator is paged |

The numbers are planning defaults to be tuned in the slice 12 load test, not legal values. Abuse by construction: there is no endpoint that accepts a recipient or a body, so the platform cannot be used as a spam relay; recipients are only verified active members of the tenant; templates are system-owned; header values come from schema-validated fields and CR or LF characters are rejected; `Reply-To` is never set from user input; and a "send me a test" action sends only to the caller's own verified address at one per minute. Sender-domain authentication (SPF, DKIM, DMARC) is a per-deployment setup step in the runbook (ADR-0012 profile checks assert it in `production`, not in `demo`, where mail goes to a sandbox only).

### D8. Data model, tenancy, retention and observability

**Tables.** All carry `tenant_id` with `ENABLE` and `FORCE ROW LEVEL SECURITY` and the predicate `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`, use composite foreign keys `(tenant_id, x_id)`, and declare one table class in the registry that the fitness test reads (ADR-0005 Amendment). `owner_org_id` is the recipient's organisation at the time the row is created, so the PRV restrictive policy keeps a party's recipients' notifications from another party's queries, even when the party-scope variable is wrongly set.

| Table | Class | Key columns | Notes |
| --- | --- | --- | --- |
| `notification` | PRV (no `project_id` required, nullable) | `id`, `tenant_id`, `owner_org_id`, `project_id?`, `recipient_user_id`, `seq` (identity), `event_id`, `type_key`, `class`, `urgency`, `record_type?`, `record_id?`, `params jsonb` (S0, at most 1 KB, schema-validated), `reasons text[]`, `group_key`, `created_at`, `read_at?` | Unique `(tenant_id, recipient_user_id, event_id)`. Index `(tenant_id, recipient_user_id, seq DESC)` and a partial index on unread. No content, no address |
| `notification_con` | CON (owner ruling L-039, ADR-0005 Amendment 4) | The `notification` columns plus `contract_id uuid NOT NULL` | **A notification raised from a CON record is itself CON.** It holds commercial notifications only, has the PRV recipient policy and the CON restrictive policy (`contract_id` membership via `contract_party`), and carries the same ids-only content. One class per table and no nullable `contract_id` with a conditional policy, because policies may not contain `OR`. Application-level `canView` alone would leave a former member exposed to any new query or signal after `remove_contract_party`; the table policy makes the database the backstop |
| `notification_delivery_con` | CON | The `notification_delivery` columns plus `contract_id uuid NOT NULL`, composite FK to `notification_con` | Delivery state for commercial notifications, same two policies |
| `notification_inbox` (view) | `security_invoker` view, not a table | `UNION ALL` of `notification` and `notification_con` projected to the common columns | **`seq` comes from one shared sequence across `notification` and `notification_con`**, so the inbox orders and the `read-all` watermark compares one monotonic value; `read-all` updates both tables up to the watermark (each under its own policy). The inbox, unread count and digest builder read this view, so each underlying policy applies to the caller. Rows from `notification_con` carry `contract_id` only inside the view, never in an API field, and WSH-derived rows in `notification` carry no contract id |
| `notification_delivery` | PRV | `id`, `tenant_id`, `owner_org_id`, `notification_id`, `channel`, `idempotency_key`, `status` (`pending`, `deferred`, `sending`, `sent`, `failed`, `suppressed`), `suppress_reason?`, `decided_by`, `attempt`, `not_before`, `next_attempt_at`, `claimed_at?`, `locale`, `last_error_code?` (our code plus the enhanced status such as `5.1.1`, never the relay's text), `provider_message_id?`, `rendered_hash?`, `created_at`, `sent_at?` | Unique `idempotency_key`. Partial index `(next_attempt_at) WHERE status IN ('pending','deferred')` for the tick. Holds no address or subject. `rendered_hash` lets an operator prove what was sent without storing it |
| `notification_preference` | TEN, repository-restricted to the user | `tenant_id`, `user_id`, `class`, `channel`, `enabled`, `row_version` | Primary key `(tenant_id, user_id, class, channel)`. Writes check the lock rules in D4. Optimistic concurrency uses `row_version`, surfaced as `rowVersion` and an `ETag`; a stale `If-Match` returns `409 STALE_VERSION` |
| `notification_user_settings` | TEN, repository-restricted | `user_id`, `timezone`, `quiet_start`, `quiet_end`, `digest_enabled`, `digest_local_time`, `digits`, `row_version` | One row per user. Same `If-Match` and `ETag` rule |
| `notification_digest_state` | TEN | `user_id`, `next_run_at`, `last_run_at`, `last_notification_seq` | Kept apart from settings so the digest job's writes do not conflict with user edits |
| `notification_tenant_policy` | TEN | `tenant_id`, per-class lock overrides, default quiet hours, rate-limit overrides, `email_include_title` | One row per tenant. Edits need `notification_admin:manage` and are audited |
| `email_suppression` | TEN | `tenant_id`, `address_hmac`, `reason`, `since`, `expires_at?`, `source_delivery_id?` | Unique `(tenant_id, address_hmac)`. No address |
| `work_item_ack` | PRV | `tenant_id`, `owner_org_id`, `work_item_id`, `user_id`, `acknowledged_at` | User state, separate from the projection (D2) |
| `work_item_rebuild_run` | TEN | `id`, `tenant_id`, `mode` (`rebuild`, `compare`), `status`, `started_at`, `finished_at`, per-source row counts | Counts only |

`work_item` and `workflow_timer` stay owned by ADR-0014. The planner's inbox dedupe rows are ADR-0013's table. No new global table is added.

**Amendment, 2026-12-22 (leader ruling, P-NTF1).** This replaces the rows above where they differ.

- `notification` is table class **TEN**, not PRV, with `project_id` nullable. A project-scoped class would hide one person's feed across projects, which `GET /v1/me/notifications` returns.
- It carries four restrictive policies beside the tenant policy, each a reviewed exception in the fitness registry: reads and updates need the organisation the row was made for (`app.party_org_id`) **and** the recipient (`user:<id>` in `app.principal_keys`). A missing organisation or user returns no row. Inserting stays open to the planner, which binds only the tenant. The database therefore also enforces the per-user rule of D5.
- The application role may insert and read rows and update `read_at` only. It cannot delete.
- `record_type` and `record_id` are required. A row with no record could not be authorised at read time.
- Commercial types are refused at registration until `notification_con` and the contract-party tables exist. A status notice that carries no amount is not commercial.
- `notification_inbox` arrives with `notification_con`; until then the feed reads `notification`.
- Change to D1: `describe` is registered once per **record type**, not per notification type, because one type such as `workflow.step_assigned` spans submittals, RFIs and others. A record type registered for workflow or notifications without a describer fails the start-up check.
- Change to D1: there is no free `paramsSchema`. A type declares each param with a kind from a closed list (`record_ref`, `catalogue_key`, `date`, `small_count`), so free text, names and amounts cannot be declared.
- `notification_preference` and `notification_user_settings` are written only by their own person (restrictive INSERT and UPDATE policies, and UPDATE on the choice columns only). Reading them was at first tenant-wide; the amendment of 2026-12-22 below replaces that.
- A record type's describer ships no later than the first code that emits an event about that type. An event planned with no describer is dropped as `no_describer` and is not planned again.
- The unread count asks `describe` like the list does, so an item the reader can no longer see is not counted. It reads at most 500 unread rows, newest first, and returns at most 99 with `capped`. Past 500 rows the number is a lower bound: it can be lower than the truth, never higher.

**Permissions** (spec 01 §3.3 catalogue changes in Required changes): the existing `my_work:read`, `notification_pref:view` and `notification_pref:edit`; new `notification:view` (own feed, in the baseline set every member holds) and `notification_admin:view` and `notification_admin:manage` (delivery failures, suppressions, rebuild, tenant policy). Every route declares its policy; a test fails the build otherwise (ADR-0005).

**API summary** (OpenAPI 3.1 is the contract, Standards §9; errors as RFC 9457 with `requestId`):

| Endpoint | Permission | Notes |
| --- | --- | --- |
| `GET /v1/me/work-items`, `GET /v1/me/work-items/counts`, `POST /v1/me/work-items/acknowledge` | `my_work:read` | D2 |
| `GET /v1/me/notifications`, `GET /v1/me/notifications/unread-count` | `notification:view` | Keyset paging, limit at most 100, read-time authorisation |
| `POST /v1/me/notifications/{id}/read`, `POST /v1/me/notifications/read-all` | `notification:view` | `read-all` takes a `seq` watermark so a notification that arrives mid-click stays unread. A hidden or foreign id is `404 NOT_FOUND` |
| `GET /v1/me/notifications/stream` | `notification:view` | SSE, D3 |
| `GET`, `PUT /v1/me/notification-preferences` | `notification_pref:view`, `:edit` | The client sends `If-Match` with the ETag; the response carries `rowVersion` and an `ETag`; a mismatch is `409 STALE_VERSION`; `MANDATORY_CLASS_LOCKED` (422). There is no `expected_version` body field |
| `POST /v1/notifications/unsubscribe` | Signed token, no session | D6, uniform `200` |
| `GET /v1/admin/notification-deliveries`, `POST /v1/admin/notification-deliveries/{id}/retry`, `DELETE /v1/admin/email-suppressions/{id}`, `POST /v1/admin/my-work/rebuild` | `notification_admin:view` or `:manage` | `Idempotency-Key` on the three writes, stored in the shared platform idempotency store (the `(tenant_id, idempotency_key)` store with request hash and stored response that ADR-0014 D8 describes, generalised by the API-conventions work), not in a table of this module. Delivery list shows status, code and recipient user reference, never an address. R5 (project scoping of routes) does not apply to the `/v1/me/...` and tenant-admin routes of this ADR, because they span projects; every row they return is still filtered by RLS and `canView` |

New error codes for the catalogue (Standards §5): `MANDATORY_CLASS_LOCKED` (422). All other cases use `NOT_FOUND`, `REFERENCE_INVALID`, `FORBIDDEN`, `VALIDATION_FAILED`, `STALE_VERSION` and `IDEMPOTENCY_KEY_REQUIRED` as defined.

**Retention** (product defaults, configurable per tenant, not legal values): notifications 90 days after creation (read or not), deliveries 90 days, closed work items 30 days (the engine's decisions and the audit log, not the projection, are the record), suppressions until cleared or their expiry, digest state while the user exists. Purge jobs delete in bounded batches with `SKIP LOCKED`. **Notifications are not evidence**: the facts live in the audit log (identifiers and hashes only) and the owning records. No legal hold applies to them (spec 01 R-16 is for records and attachments). A user erased under PDPL has notification, preference, settings, ack and digest rows deleted in the same job that removes the user row; the audit log keeps identifiers and hashes only, so the open counsel question D-14 is unchanged by this ADR.

**Observability.** Structured logs carry `notificationId`, `deliveryId`, `eventId`, `tenantId`, `type_key`, `class`, `channel`, `status`, the error `code`, `attempt` and the correlation id, and never an address, subject, title, `params` or relay text. Metrics (OpenTelemetry, bounded labels only: type, class, channel, status and reason enumerations; no tenant, user or record labels, to keep cardinality bounded):

- `notification_planned_total{type,class}` and `notification_suppressed_total{reason}`;
- `notification_delivery_total{channel,status}` and `notification_delivery_latency_seconds{channel,class}` (event time to `sent`);
- `notification_signal_latency_seconds` (event time to SSE signal), the series behind the 5-second p95 target N-4;
- `notification_queue_depth{status}` and `notification_oldest_pending_age_seconds{class}`;
- `notification_reclaimed_total`, `notification_sender_rejected_total`, `notification_storm_total`;
- `sse_connections` (gauge), `sse_connect_total{outcome}`, `sse_close_total{reason}`;
- `mywork_drift_rows_total{source,kind}` and `mywork_rebuild_duration_seconds`.

Alerts (each with a runbook entry, Standards §13): oldest pending mandatory delivery older than 5 minutes; dead-letter or quarantine non-empty for a notification consumer; failed share above a threshold over 15 minutes; any `sender_rejected`; non-zero My Work drift; SSE error ratio. A debug aid, not a shortcut around authorisation: an administrator-only "explain" view for one delivery shows the decision trail (`decided_by`, suppress reason, attempts, codes) with ids only.

### D9. Failure modes

| Failure | Behaviour |
| --- | --- |
| Valkey down | Signals and the rate-limit bucket stop. Tick scheduling falls back to the process restart recovery path described for ADR-0014. Sends defer (fail closed on the bucket). Clients drop to polling. Nothing is lost |
| Relay down or slow | Deliveries retry with backoff, then `failed` and visible. In-app is unaffected |
| PostgreSQL failover | In-flight claims roll back. Reclaim of `sending` rows after 10 minutes covers a crash after commit |
| Policy service error at send or read | Send retries and never fails open. A read returns `503` rather than an unfiltered page |
| Poison event (bad params, unknown type) | ADR-0013 retries then dead-letters and quarantines. The producer's test would have caught it at registration; the metric pages |
| Event replay or redelivery | Inbox dedupe plus unique keys: no second notification or email |
| Template error (missing key, render exception) | Delivery `failed` with code `TEMPLATE_RENDER_FAILED`, logged with ids, no retry (a retry cannot fix code) and an alert. CI catalogue checks should have prevented it |
| Recipient has no verified address | Delivery `suppressed` (`no_address`); in-app only; admin sees it |
| Recipient removed or suspended mid-flight | Send-time check suppresses (`inactive_recipient`) |
| User changes locale, quiet hours or time zone after planning | Locale and zone are read at send time. `not_before` is recomputed when settings change for pending deferred rows |
| Event storm | Storm breaker (D7) |
| Proxy buffers or drops SSE | Heartbeat every 15 seconds, no-buffering header, 10-minute recycle, then the polling fallback |
| Clock skew between nodes | `not_before`, `next_attempt_at` and digest times are computed with the database `now()`, not application clocks |

### Threat analysis (STRIDE, abridged; Standards §7)

| Threat | Control |
| --- | --- |
| **I**nformation disclosure of a hidden record through a notification, count, digest or email (D-04, T-02) | Ids only at rest, batch `canView` at plan, send and read, counts over the checked set, S0-only email content, no S1 to S4 ever |
| **I**nformation disclosure through the stream | Signal-only payloads, cookie auth with no token in a URL, no CORS, session binding, 10-minute recycle |
| **S**poofing and confused deputy in the planner (T-16) | Tenant and party context from the signed envelope and membership, never from producer fields |
| **T**ampering: forged cursor, forged unsubscribe token | HMAC-signed, user- and tenant-bound cursor. Signed unsubscribe token scoped to one class and channel, uniform response |
| **R**epudiation of "I was never told" | Delivery rows with `decided_by`, codes, `rendered_hash`, plus the engine's audit entries. Notifications are explicitly not evidence of approval |
| **D**enial of service: email bombing, storm, unbounded streams | Per-tenant, per-recipient and per-deployment limits, storm breaker, per-user and per-node stream caps, bounded batches |
| **E**levation: using notifications as a spam or phishing relay | No send API, system-owned templates, verified member recipients only, links from configuration, no magic links |
| Open redirect or login phishing through email deep links | Links carry only the record id. Return-path validation is owned by ADR-0011 |

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| **1. In-house planner and dispatcher on PostgreSQL, outbox consumers, SSE signals (chosen)** | No new stateful service per client (L-031). RLS, party scope and audit apply directly. One authorisation path for reads. Postgres is the queue of record. Fits ADR-0013 and ADR-0014 | We write the pipeline, preferences, templates and bounce handling | Chosen |
| 2. Third-party notification platform (hosted or self-hosted workflow and inbox products) | Ready-made preferences, digests and inbox components | A hosted one moves recipient data and event content outside the client's hosting choice and our RLS (T-32, L-031). A self-hosted one adds its own stateful services per client (the component list is **UNVERIFIED**, none was evaluated). Tenant and party scope, per-record authorisation and S0-only rendering would still be ours | Residency and per-client operations burden. Revisit only for push and WhatsApp delivery, as channel adapters |
| 3. Write notifications synchronously in the producer's transaction | Exact and immediate, no event lag | Couples every module to the notification module's tables (breaks Q-9 style boundaries), lengthens every business transaction, and cannot defer or retry sends | Events through the outbox keep modules decoupled and the 5-second target is met by the consumer path. The engine's own work items are the exception, already written in its transaction (ADR-0014) |
| 4. Query-on-read My Work across module tables | No projection to keep consistent | Cross-module joins and N policy checks per row, no way to sort or count cheaply, modules' tables become a shared interface, breaks Q-9 | A projection with a rebuild path is faster and keeps module tables private |
| 5. Valkey as the inbox store | Very fast, natural pub/sub | Not a source of truth, no RLS, no transactional write with the engine, lost on flush | Postgres holds rows. Valkey carries signals only |
| 6. WebSocket for real time | Bidirectional | We need server to client only. Needs an upgrade path through every proxy and the Helm ingress, cross-site WebSocket hijacking needs an `Origin` check of its own, and the BFF's cookie and CSRF design (ADR-0011) was built for plain HTTP | SSE is plain HTTP with the same cookie and guard |
| 7. Polling only | Simplest, no long-lived connections | About 1,000 requests per second at the assumed 5,000 concurrent users and a 5-second interval, or a slower feel at longer intervals | Kept as the fallback, not the primary |
| 8. Long polling | Works through old proxies | Reconnect storms, no standard resume | SSE has built-in reconnect and is simpler |
| 9. Managed real-time service (hosted pub/sub) | No connection handling | Third party in the signal path, residency, per-client cost, one more vendor | Signals carry nothing, but the connection still identifies users to a third party |
| 10. Email through a provider HTTP API as the primary transport | Delivery webhooks for bounces, per-message ids | Locks the port to a provider. ADR-0012 requires SMTP for portable production | SMTP is the port. A provider adapter can implement the same port per deployment |
| 11. Rich emails with record content for convenience | Fewer clicks | Forwardable, retained by third parties, outside our authorisation, wrong for S1 and above (T-32, T-30) | Link-only with S0 facts. Titles off by default |
| 12. Tenant-editable email templates | Branding and wording control | Phishing and injection surface on our sender domain, translation drift | System templates in R1, a later ADR for branding |
| 13. Notification module owns SLA timers | One place for "reminders" | Two clocks for one fact, evidence-grade timers outside the engine's transaction | ADR-0014 owns clocks. This module only reacts |

## Consequences

- **Positive:** one authorisation model for every read, send and count, with three independent checks. Nothing personal or confidential sits in notification tables, so retention and erasure are simple. A lost event is repairable (rebuild and compare). No new stateful service is installed per client. A new channel is an adapter plus templates. Failures are visible to administrators with a cause and nothing is silently dropped.
- **Negative:** we own preferences, templates, bounce handling and the delivery pipeline. Read-time policy checks add a batch call to every page and count (to be measured, Standards §11). Pages can return fewer rows than the limit. SMTP gives at-least-once and an occasional duplicate. Capped counts ("99+") and no facet counts in R1. Email carries little, so users click through more. Suppression is per tenant, so a bad address is learned once per tenant.
- **Follow-ups:**
  - Implementation slices below, after ADR-0013 and the first ADR-0014 slices (engine events, `work_item`) and `@pm/policy` batch `canView` exist.
  - The leader's spec-edit pass applies Required changes.
  - ADR-0012 and the Helm chart: edge must negotiate HTTP/2; relay configuration for SPF, DKIM and DMARC; a `production` profile check for them.
  - ADR-0011: a non-extending session read for the stream heartbeat (confirm it exists or add it).
  - Policy service design (`@pm/policy`): batch `canView(actor, refs[])`, at most 100 refs per call.
  - Counsel: whether UAE rules (PDPL, telecom regulator spam rules) add consent requirements for optional digest emails is **UNVERIFIED**. The design is opt-out with one-click unsubscribe and does not depend on the answer.
  - Email-client RTL rendering across Outlook, Gmail and Apple Mail is **UNVERIFIED**. Slice 8 adds a manual test matrix before pilot.
- **Revisit when:** push or WhatsApp arrive in R2 (confirm the port and consent model); counts need facets; measured policy cost per page breaks the p95 budget (then a policy-aware aggregate or a visibility flag maintained by consumers); a client needs delivery receipts or inbound reply by email; tenants ask for branded templates; per-tenant suppression proves too costly; or the SSE connection count per node becomes the scaling limit.

## Implementation plan

PR-sized slices (each under about 400 changed lines of non-generated code, Standards §12), in dependency order. Slices 1 to 5, 7 and 8 are the R1 minimum for a pilot. Each slice lists the tests that gate it.

| # | Slice | Depends on | Key tests |
| --- | --- | --- | --- |
| 1 | Module scaffold, `registerNotificationType`, class catalogue, startup validation, migrations for `notification`, `notification_con`, the `notification_inbox` view, `notification_preference`, `notification_user_settings`, registry entries and RLS fitness | ADR-0013 consumer framework | Registration failures (duplicate, missing template, S1 param, type registered for both tables, `owner_org` resolver that returns a non-owner on the fixture, `commercial` type with a free resolver, or whose resolver returns a non-member consultant or client on the fixture subcontract), RLS two-tenant tests, a direct read of `notification_con` by a non-member returns zero rows, fitness test that `EmailTransport` has only the two carved-out callers, party-scope tests, composite-FK check |
| 2 | Planner consumer: recipients, class and preference resolution, mandatory locks, quiet-hours `not_before`, plan-time authorisation, idempotent inserts, signal publish | 1, `@pm/policy` | Redelivery creates one row, hidden recipient gets none, locked class cannot be muted, DST-free and non-UAE zone window maths |
| 3 | In-app read API: list, unread count, read, read-all watermark, `describe` batch port, read-time authorisation | 1, 2 | Hidden record omitted and uncounted, CON fixture yields no row for a non-member consultant or client, member removal hides existing rows, no N+1 (query count asserted), same-org other user gets 404 |
| 4 | SSE stream, Valkey fan-out, coalescing, caps, session binding, client leader-tab and polling fallback | 3, ADR-0011 | Signal carries no content, logout closes stream, idle timeout not extended, Valkey stopped falls back to polling, latency measurement against the 5 s p95 |
| 5 | My Work read side: list, filters, keyset paging, counts over the checked set, acknowledge, visibility consumers, overdue sweeper | ADR-0014 `work_item`, `@pm/policy` | Count never rises for an unseen record, cursor forgery rejected, ordering and paging property tests, sweeper skips engine rows |
| 6 | My Work rebuild and compare mode, `WorkItemSource` port, drift metric, admin endpoint | 5 | Rebuild equals live projection, concurrent events and rebuild converge, lost-event drill |
| 7 | Email: `EmailTransport` port, SMTP adapter, dispatcher claim, retries with jitter, failure state, admin delivery view, reclaim | 2 | Fitness test that `EmailTransport` has only the two carved-out callers (invitations and one-time system mail) plus the dispatcher, SKIP LOCKED two workers send once, crash-after-accept duplicate window test, retry only on transient codes, no network call inside a transaction |
| 8 | Templates: ICU catalogues EN and AR, layout, bidi handling, date and digit formatting, hostile-fixture content test, CI parity check | 7 | Golden files per template and locale, plural categories, no S1 to S4 marker, manual RTL client matrix |
| 9 | Preferences API and UI contract, tenant policy, one-click unsubscribe | 2, 8 | Locked classes, `STALE_VERSION`, token forgery and replay, uniform response |
| 10 | Digest job | 8, 9 | Re-authorised at send, skipped when empty, one per local day |
| 11 | Bounce ingest port, suppression table, soft and hard rules, adapter for the demo sandbox and one production relay | 7 | Code classification table tests, suppression keyed hash, clear and expiry |
| 12 | Per-tenant and per-recipient limits, storm breaker, metrics, alerts and runbook, load test | 7 | Limit fail-closed with Valkey stopped, storm switches to digest, k6 run on the seeded dataset |

## Test plan

- **Unit and property:** class and lock resolution, quiet-hours window arithmetic (including zones with daylight saving), retry schedule bounds with fake clock and seeded jitter, bounce code classification, cursor signing, count capping, merge of `reasons`.
- **Integration (real PostgreSQL, CI):** RLS and party-scope isolation for every table; hidden records on every read path (feed, count, My Work, digest, email); redelivered events; concurrent dispatch workers; rebuild against live events; crash and reclaim; policy-service failure at send and at read (fail closed).
- **Security:** hostile-fixture template test for S1 to S4 content; the subcontract payment-application fixture for CON (D5); forged or cross-user cursor and unsubscribe token; stream auth, logout and idle behaviour; header-injection fixtures; deep-link host built from configuration only.
- **Accessibility and i18n:** AR and EN parity, RTL layout checks on the feed and My Work screens (WCAG 2.2 AA, Standards §10), live-region announcement of new notifications, keyboard operation of the bell and inbox.
- **Load (proposal, confirmed in slice 12):** seeded multi-tenant dataset sized from spec 01 (20,000 named users) to measure planner throughput, policy batch cost per page, dispatcher drain rate and SSE connections per node.

## Open questions

- **For the owner (business):** none blocking. Defaults chosen for sign-off at the R1 review: email shows no record titles unless the tenant enables it; Western digits by default in Arabic; digest and activity email are opt-out with one-click unsubscribe.
- **For the leader (technical):**
  - Confirm the reading of "mandatory": in-app locked for `assignment`, `deadline` and `safety_critical`, email lockable off only for the first two (D4).
  - Confirm that quiet hours suppress interruption, not feed visibility (a clarification of AC-27).
  - Confirm the two new engine events `workflow.reminder_due` and `workflow.escalated`, and `work_item.overdue` for module-sourced items.
  - Confirm that `@pm/policy` will expose batch `canView` with a 100-ref limit before slices 2, 3 and 5.
  - Confirm the `WorkItemSource` port as an extension of G-12 (modules must list their open assignments to publish work items).
  - Confirm HTTP/2 as an edge requirement for the web origin.

## Required spec changes

For the leader's spec-edit pass. Nothing in the specs or existing ADRs was edited by this ADR. No other ADR is amended here.

| Document | Section | Change |
| --- | --- | --- |
| 01 | §5.1 intro | Replace "The engine owns ... notifications" with "The engine decides who must be notified and emits the event; the notification module (§5.3) delivers" |
| 01 | §5.2 | State the paging, ordering, capped-count (99+) and omit-not-mask rules, the acknowledge action, the rebuild and compare path, and the `WorkItemSource` obligation |
| 01 | §5.3 | State the class table of D4, in-app locked for mandatory classes, S0-only email content with titles off by default, one language per message, SMTP at-least-once with a possible duplicate, one-click unsubscribe for optional classes, and the retry schedule as a product default |
| 01 | AC-27, AC-28 | AC-27: quiet hours defer interruptive channels, the feed item appears without a live signal. AC-28: failed deliveries are listed with a code to `notification_admin:view`. Add acceptance criteria for hidden-record omission in feed, count and email, send-time suppression, replayed event creating one email, and My Work drift detection |
| 01, ADR-0005 Amendment 4 | §3.5, §3.3 | Apply the CON table class (L-039) to the batch `canView`, `describe`, counts, recipient resolvers and digests of this ADR. `@pm/policy` must expose CON-aware `canView` before slices 2, 3 and 5 |
| ADR-0014 (PR #43) | work items, D7 | Add a `work_item_con` sibling table (`contract_id NOT NULL`, PRV recipient and CON restrictive policies) for work items raised from CON records, matching the `facts_public` and `facts_commercial` split, and a `security_invoker` `UNION ALL` read view. Keep WSH-derived work items free of contract ids |
| ADR-0013 and ADR-0005 Amendment 4 | outbox, CON | Outbox events about CON records are CON: ids and status only, consumed only by `contract_party`-scoped consumers |
| `@pm/contracts` | problem codes | Add the specific problem code `MANDATORY_CLASS_LOCKED` (422), accepted by the leader |
| 01 | §3.3 catalogue | Add `notification:view` (baseline for every member), `notification_admin:view`, `notification_admin:manage`. Update `scripts/check_permission_catalogue.py` inputs in the same PR |
| 01 | §4.2 | Add the tables of D8, with their table classes |
| 01 | §10 | Add the endpoints of D8 |
| INTEGRATION_MAP | event catalogue | Add the `workflow.*` events `workflow.reminder_due` and `workflow.escalated` (and the ADR-0014 events `workflow.step_opened`, `workflow.step_decided`, `workflow.returned` that the notification types consume), `work_item.overdue` and `notification.delivery_failed`. Note that `work_item.overdue` is emitted by the platform sweeper for module-sourced items only |
| INTEGRATION_MAP | G-12 | Extend the registration to `WorkItemSource.listOpenAssignments` |
| ADR-0014 (when it is accepted or amended) | D5, D7 | Add `workflow.reminder_due` and `workflow.escalated` to the timers' outbox events and the event catalogue |
| ADR-0011 (when it is accepted or amended) | D5 | A session read that does not extend the idle timeout, for the SSE heartbeat |
| ADR-0012 and the Helm chart | profiles | Edge negotiates HTTP/2. SPF, DKIM and DMARC checked in the `production` profile |
| ROADMAP | Phase 3 | Add the slice order above after ADR-0013 and the first ADR-0014 slices |

## Sources

All pages were read on 2026-12-07. Items marked UNVERIFIED in the text were not confirmed against a primary source.

- Server-sent events (processing model, `Last-Event-ID`, retry, comment keep-alive, 204 stops reconnect): <https://html.spec.whatwg.org/multipage/server-sent-events.html>
- MDN, using server-sent events (six connections per browser and domain over HTTP/1.x, 100 streams default over HTTP/2, "won't fix" in Chrome and Firefox): <https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events>
- RFC 8058, Signaling One-Click Functionality for List Email Headers (HTTPS URI, `List-Unsubscribe-Post`, DKIM coverage, no cookies, no redirects): <https://www.rfc-editor.org/rfc/rfc8058>
- RFC 3463, Enhanced Mail System Status Codes (class 4 persistent transient, class 5 permanent, 5.1.1 bad destination mailbox): <https://datatracker.ietf.org/doc/html/rfc3463>
- RFC 5321, Simple Mail Transfer Protocol (reply code classes 4yz transient and 5yz permanent): <https://www.rfc-editor.org/rfc/rfc5321>
- RFC 3464, An Extensible Message Format for Delivery Status Notifications: <https://www.rfc-editor.org/rfc/rfc3464>
- CLDR language plural rules (Arabic: zero, one, two, few, many, other): <https://www.unicode.org/cldr/charts/49/supplemental/language_plural_rules.html>
- UTS #35 part 3, numbers (numbering systems and the `nu` keyword): <https://unicode.org/reports/tr35/tr35-numbers.html>
- CLDR users list, default numbering system for Arabic locales (`ar` is `arab`, `ar_MA` and `ar_DZ` are `latn`): <https://corp.unicode.org/pipermail/cldr-users/2019-April/000917.html>
- PostgreSQL `SELECT` with `SKIP LOCKED` and row-level locks (as cited in ADR-0014): <https://www.postgresql.org/docs/current/sql-select.html>
- BullMQ at-least-once delivery, repeatable jobs and stalled jobs (as cited in ADR-0014): <https://docs.bullmq.io/>
- Repository inputs: spec 01 §3.5, §5.1 to §5.3, R-21, R-26, R-32, AC-27, AC-28; `docs/product/UPGRADES.md` U-03, U-04, U-09; integration map events E-01 to E-03 and gap G-12; threat model TB8, T-02, T-16, T-30, T-32, D-04; ADR-0004, ADR-0005 (and the amendments in PR #42), ADR-0010, ADR-0011 (PR #29), ADR-0014 (PR #43).

### Amendment: who reads preferences and settings (2026-12-22)

- **Context:** reading `notification_preference` and `notification_user_settings` was tenant-wide, so that the planner could read mutes. Any session of the tenant could then read everyone's quiet hours, muted classes and time zone.
- **Decision:** row security shows a person only their own rows. The planner calls `notification_muted_recipients(user_ids, class, channel)`, owned by the NOLOGIN role `pm_notification_definer` (RULINGS §3). It takes at most 1000 ids, reads the tenant from the transaction, returns only which of those people muted the class, and returns nothing when a person is bound. Quiet hours and digest settings get their own function with the delivery slice.
- **Change to D1:** a catalogue key param is a `z.enum` of its closed set, not any string of a key's shape.
- **Remaining limit:** server code that binds only the tenant can still ask who among named ids muted a class. Closing that needs a separate consumer role with its own connection pool in the worker runtime; that is the later way out.
