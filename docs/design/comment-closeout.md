# Closing out the consultant's comments before a new revision (U-46)

**Basis:** ledger L-083, `UPGRADES.md` U-46, spec 02 R-28, design
`markup-and-stamps.md`, RULINGS §26.

## 1. Points

A **point** is a sealed comment that asks for action, or a sealed mark, of a
reviewing step on an earlier revision of the submittal. A comment marked "for
information" is no point. The contractor's own check gives none: those words are
the contractor's. A point is not a row of its own; it is the sealed comment or
mark, which never changes.

| State | Meaning |
| --- | --- |
| `open` | No answer yet, or the consultant reopened it and no newer answer exists |
| `answered` | The submitter answered; the consultant has not judged it |
| `closed` | The consultant closed it, or approved a revision that answers it |

## 2. Answers and verdicts

- **Answer.** The submitting company writes it on the draft of the next
  revision: `done` or `not_done`, words (required for both), and optionally a
  file of that draft and a page. It can be changed or removed while the revision
  is a draft, and never after. A recall makes the draft editable again.
- **One answer for many.** "Answer the rest" gives one answer to every named
  point that has none, because a marked drawing holds many marks.
- **Verdict.** The holder of the open reviewing step says `close` or `reopen`
  (words required to reopen). It is private to that company until the decision,
  which seals it, as marks are. It is in the digest of the drafts, so a decision
  never seals a verdict its maker did not see.
- **Gate.** A revision cannot be sent while a point of an earlier revision is
  `open` and this revision holds no answer to it.
- **Approval.** An approval is refused while a verdict of the step says
  `reopen`.

Neither an answer nor a verdict touches the signed decision or its sealed marks.

## 3. Who reads

An answer is part of the revision it answers on, so whoever reads that revision
reads it (RULINGS §31 and #458): the submitter at once, the others when the
revision reaches them. A sealed verdict is told as the outcome of its step is
(`mayReadResult`). A company with no grant on the submittal gets 404.

## 4. Tables and routes

| Table | Class | Writes |
| --- | --- | --- |
| `submittal_point_answers` | GRT child of the answering revision | The submitting company, while the revision is a draft |
| `submittal_point_verdict_drafts` | PRV | The step's company, one for each point and step |
| `submittal_point_verdicts` | GRT child of the reviewed revision | Insert only, in the transaction of the decision |

Under `/v1/projects/{projectId}/submittals/{submittalId}/revisions/{revisionNo}`:

| Method and path | Who |
| --- | --- |
| `GET /points` | `submittal:view` |
| `PUT /points/{pointId}/answer`, `DELETE` | May edit the draft; `If-Match` to change |
| `POST /point-answers` | The same, for many points without an answer |
| `PUT /points/{pointId}/verdict`, `DELETE` | Holder of the open reviewing step |

Two people at once: the second change of one answer or verdict is a stale
version. A person who left: answers keep their name; a verdict draft belongs to
the step, so any colleague who may write on it can change or remove it.

## 5. Where this departs from U-46 and leaves questions

- U-46 says a resubmission waits until every action is closed **and accepted**.
  The consultant judges on the new revision, so the gate asks for an answer.
- The words of the decision itself are not a point.
- A mark has no "for information" flag, so every mark of a reviewing step is a
  point.
