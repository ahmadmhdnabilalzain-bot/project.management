# Drafts that work without a signal (U-57)

**Status:** first slice (site blockers). **Basis:** U-57, gaps G5 and G6, [site blockers](blocker-register.md).

## 1. What a person does

A site engineer opens the blocker form (`blockers/new`, the register's own), writes it and adds photos. Every change is kept on the
device at once. "Raise" puts it in **Waiting to be sent**. It goes when there is a signal, once. What
waits, and what the server refused and why, is listed until it is gone.

The page must have been opened while there was a signal. Opening the app itself without one (a
service worker) and the other records of U-57 (daily report, inspection, snag) come later.

## 2. Rules

| Rule | How |
| --- | --- |
| Nothing is lost when the signal goes, the tab closes or the battery dies | Written to IndexedDB on every change, photos when they are picked |
| Sent once | The draft's id is the blocker's `clientId`: a repeat answers with the same blocker |
| The server decides; nothing is overwritten | A draft only ever creates. A refusal keeps the draft, with the reason |
| A draft belongs to one person and one company on one installation | Encrypted (AES-GCM) with a key the server derives for that person and company. The key is held in memory only |
| Nobody else on the device can read it | Another person gets another key. Someone else's drafts are never listed |
| A draft is sent only as its writer | Before each draft the tab asks whose session it is, and every request of the send names the writer (`X-PM-Acting-As`). The server answers `409 ACTING_AS_CHANGED` to anybody else and does nothing |
| A blocker names a place or an activity | A person limited to some places picks one of them. Without an activity, they also pick who holds it |
| Signing out says what is unsent before it removes anything | Sends what it can, then asks, with the number. "Yes" removes them |
| No money on the device | The form has no cost field. The choices kept are names and codes of places, activities and companies |
| Size limit | 20 drafts, 8 photos each, 10 MB a photo, 60 MB together. Each says so in words |

**A session that ran out, and another person signs in.** The first person's drafts stay on the
device, unreadable to the second, and are removed after 14 days. This differs from unsent marks
(removed at once): a blocker written in a basement must survive until its writer is back.

## 3. Sending

One at a time, in one tab (a Web Lock): at start, when the browser reports a signal, and every 30
seconds while something waits.

| Answer | The draft |
| --- | --- |
| `200`, `201` | Its photos are attached to the blocker, one by one, then it is removed. A photo is named after its own id, so a repeat finds it and adds no second copy |
| No answer, `429`, `5xx`, `401` | Waits |
| Raised, and the blocker takes no more photos from its raiser | Kept as refused, saying that the blocker was raised. It can only be removed |
| `409 ACTING_AS_CHANGED`, or another writer signed in | Waits for its writer; the send stops |
| Any other `4xx` | Kept as **refused**, with the reason. The person corrects it and sends again, or deletes it |

## 4. Server

- `GET /auth/draft-key`: 32 bytes, `HKDF-SHA-256` from a key the installation already holds
  (RULINGS §28, "no new key where one can be derived"), label `pm.device-draft.v1`, tenant, person and
  company. `no-store`. If that key is rotated, kept drafts cannot be read and are offered for removal.
- `GET /v1/projects/{projectId}/blocker-choices` (`blocker:create`): the register's directory, for a
  raiser who may read no register. Only live places the caller may raise at, live activities, and the
  companies their company may name (RULINGS §32). The one menu entry takes either permission; without
  `blocker:view` it leads straight to the form.
- Photos: the record type `blocker` becomes attachable (table class `WSH`), readable by who sees the
  blocker. Whoever raised a blocker lists, adds and reads its photos with `blocker:create` and the
  attachment permissions alone (a foreman has no permission on the register), while it is open and
  the holding company has not acted on it (acknowledged, redated or resolved it) and they still act for the company that raised it.
