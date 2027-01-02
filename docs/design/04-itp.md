# Design 04: inspection and test plans (ITP) and hold points, release 1

Spec: `docs/product/modules/04-quality-hse-and-handover.md` (BP-6.1.1, rules R-1 to R-7, R-52,
acceptance AC-1, AC-2, AC-5, AC-7a). Sibling design: `04-quality.md`, which leaves this one open
(question T-1) and needs it for its slices S2 and S3.

Nothing here is built. The permissions `itp:view`, `itp:create`, `itp:edit`, `itp:submit`,
`itp:approve` and `wir:release_hold` are already in the catalogue.

## 1. What release 1 holds

| In release 1 | Later |
| --- | --- |
| A plan for one work package or activity, with ordered points: hold, witness, surveillance | Organisation templates (`ITPT-`) |
| Contractor drafts, consultant approves, contractor activates | A new revision of an active plan |
| A work inspection names a point; a hold point is released by its approval | Third-party release: a third party has no login (L-042), so the consultant releases |
| An unreleased hold point stops progress on the node | Schedule activities (R2) and pour cards |

## 2. Tables

Both are class WSH, with `owner_org_id` (the contractor that wrote the plan).

- `itp`: `id`, `ref` (`ITP-<project>-<seq>`), `title`, `wbs_node_id`, `discipline_code`,
  `spec_clause`, `status`, `workflow_instance_id`, `row_version`.
- `itp_points`: `id`, `itp_id`, `step_no` (unique in the plan), `point_type` (`hold`, `witness`,
  `surveillance`), `title`, `criteria`, `notice_hours`, `checklist` (the items a request copies).
  Points are written only while the plan is a draft; the database refuses it otherwise.
- `hold_point_releases`: as in `04-quality.md`, unique per point. Written only by the decision on
  the inspection, never updated.

## 3. States

`draft` → `submitted` → `approved` → `active` → `closed`, and `submitted` → `draft` when the
consultant returns it with a reason.

- One engine step, template `04.itp_approval`: permission `itp:approve`, outcomes `approved` and
  `revise_and_resubmit`, 5 working days with a reminder at 60%. The spec's `UnderReview` state is
  the open step, and is not stored.
- Submit needs at least one point, and criteria on every point (R-4).
- Activate and close are the contractor's. Close needs every hold point released.

Who reads: the owning contractor always; the main consultants from the first submit; the client
side from approval; another contractor never.

## 4. The link from a work inspection

- `inspection_requests` gains `itp_point_id`. Exactly one of the point and `no_itp_reason` is set
  (R-52), by a database check.
- The plan must be active, the caller's own, and of the request's discipline. The checklist is
  copied from the point (R-7).
- Submit is refused while an earlier hold point of the same plan has no release, or while the
  latest inspection of any earlier point is rejected (R-5, R-6):
  `HOLD_POINT_PREDECESSOR_UNRELEASED`. "Earlier" is a lower `step_no`; there is no separate list of
  predecessors.
- The requested time is at least `notice_hours` of business time away, counted by the calendar
  service: `NOTICE_PERIOD_NOT_MET`.

## 5. Releasing a hold point

The result `approved` or `approved_with_comments` on a hold point writes the release and the event
`hold_point.released.v1` (E-28) in the decision's transaction.

The inspection chain gets a second step, chosen when the instance starts by the fact
`isHoldPoint`: permission `wir:release_hold`, signature required, made the general way of signing
(pull request #661) with the second factor (#761). ITP-2 is built on both.

Whoever asked for the inspection never releases its hold point: neither the person who raised the
request nor the one who sent it, and the database refuses such a release as well.

## 6. Progress gate (port P-01)

Quality replaces `openProgressGate`. A claim above zero on a node is refused while an active plan
on that node or on an ancestor of it has an unreleased hold point. The refusal names the point.

## 7. Slices

| Slice | What | Done when |
| --- | --- | --- |
| ITP-1 | Tables, drafting, approval, activation, reads | Walked as contractor, consultant and client; another contractor finds nothing |
| ITP-2 | The link, predecessors, notice period, release and E-28; stands on #661 and #761 | AC-2 and AC-7a pass; the signature is asked on a hold point only |
| ITP-3 | Progress gate and the screens | AC-1 passes on the progress screen |
| ITP-4 | Witness notice (R-2), surveillance, templates, revisions | AC-5 passes |

## 8. What is left of M07-2a beside the plan

- **Timers.** Left out until the approval engine can take a due moment from the record. It counts
  a due time only as a duration from the opening of a step, and `04-quality.md` asks for "inspect
  on or before the requested slot" and an acknowledgement in 4 working hours.
- **Demo data.** The six inspections of `demo-seed/04-operations.yaml`, written through the
  services. It waits for ITP-2, so that the seeded requests can carry their points.
