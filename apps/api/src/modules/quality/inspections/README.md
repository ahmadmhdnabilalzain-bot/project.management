# Work inspection requests (M07-2a, first half)

Design: `docs/design/04-quality.md` §2.4 and §3.1. The API is under
`/v1/projects/{projectId}/inspection-requests`; the result is a decision of the
approval engine on the step named in `openStep`.

| State                    | What moves it                                                                  |
| ------------------------ | ------------------------------------------------------------------------------ |
| `draft`                  | The contractor sends it with a time (`submit`)                                 |
| `submitted`              | The consultant accepts the time, or proposes one the contractor confirms       |
| `scheduled`              | The inspector decides: approved, approved with comments, rejected, or returned |
| `returned`, `rejected`   | The contractor starts a new attempt (`attempts`), which is a draft again       |
| `approved_with_comments` | Becomes `approved` when the inspector has accepted every action                |
| `cancelled`              | By the contractor, before any result                                           |

Who sees what: the contractor sees all of its request. Nobody else sees a
draft, the new attempt after a rejection included. A sent request is read in
full by the inspecting consultant and, without acting on it, by the other main
consultants (lead and supervision); the client side sees its status and result
and none of its free text. `decisions` gives each attempt's outcome and reason,
with the time of the decision beside the agreed time: an inspector may come
early.

While a returned or rejected request is redrafted, the client goes on reading
what was last sent and the consultants read nothing. The place and the work
package are fixed once a request has been sent.

The screens offer only what the server names: `actions` on the request and on
each comment action, and the results an open step takes. `GET
.../inspection-choices` says whether the caller may raise a request and lists the
places and work packages to name. A place carries `only` where not every discipline may be raised
there, judged as the save judges it; a code the create request would refuse is not offered.

## Photos and files

Each attempt has its own set, record type `wir` (work) or `mir` (material) with
the attempt's id (`attemptId` in the answers), behind record grants
(`inspection.files.ts`). Each type has its own table, so a set of one kind is
never reached as the other's. The rules below are the same for both, under the
kind's own `wir:*` or `mir:*` rights.

| Who                    | Adds                                     | Reads                                                  |
| ---------------------- | ---------------------------------------- | ------------------------------------------------------ |
| Contractor             | While the attempt is a draft             | Its own at any time; the consultant's after the result |
| Inspecting consultant  | From the send until the result or return | From the send                                          |
| Other main consultants | Never                                    | From the send; the inspector's after the result        |
| Client, others         | Never                                    | Nothing                                                |

Before the result, the inspector's files are not listed to anyone else: a file's name could tell
the finding early. A return is not a result, so on an attempt sent back they stay the inspector's,
as the checklist answers do.

A main consultant who joins or comes back after a send is given the sets already sent, and a
contractor who comes back shares its own with those who joined meanwhile
(`readers-on-activation.consumer.ts`).

The screen lists the files of the attempt shown and of the attempts before it, and offers to add
one only when the record's `actions` hold `attach` (`inspection.actions.ts`, the same sides and
states as the upload admits).

Not built yet (second half): hold points and the plan-point link, the demo seed,
events `wir.result_recorded` and `hold_point.released`, timers and the notice
period, the drawing-revision and geotagged-photo checks, and the
subcontractor of a package as an involved company.

The checklist is a built-in list of four items (`checklist.port.ts`) until the
forms builder hosts it. A native Arabic reader has not checked its words.

## Material inspections (M07-3a)

Design §3.2 and Q-3: the same states, booking and result, on
`/v1/projects/{projectId}/material-inspections`, with `mir:*` rights, their own
`MIR` numbers and chain `04.mir_inspection`. `kind` on the request keeps the two
apart: each kind's routes answer `404` for the other, and open actions of one do
not hold up the other. `inspection_materials` holds the delivery, which is
fixed once the request has been sent.

Submittals record no brand, model or batch, so the system cannot compare them.
The inspector answers for each on the checklist, and a `no` on one of the three
refuses approval with `MIR_MAS_MISMATCH` (R-11): reject or return instead. The
approval named must be an approved material submittal the raiser reads;
without one the raiser says why.

The consultant's approval looks again: when the newest decision on the named
submittal returned or rejected it, approval is refused with
`MIR_MAS_NOT_APPROVED`. The check reads what the consultant's company reads. A
submittal it holds no grant on is not reported as ended; today an approved
material submittal takes no later revision, so none can end.

Not built: a submittal picker in the choices, and quarantine and goods receipt
(R3).
