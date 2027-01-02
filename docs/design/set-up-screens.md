# Set-up screens (P-INSTALL)

The screens of the routes that set an installation up. They add no rule: the server decides, and a
screen offers only what the signed-in person was told they may do.

## Who sees what

| Source | Used for |
| --- | --- |
| `companyPermissions` of the session | The menu entry "Set-up" and every button |
| `isHost` of the person's own company | The wording for the host and for a guest company |
| The company's members | Whether another company already has a signed-in administrator |

## Screens

| Path | What it does |
| --- | --- |
| `/set-up/companies` | Companies on record, with a login or without; add one |
| `/set-up/companies/:id` | Its people and open invitations; invite, send again, withdraw, remove |
| `/set-up/projects` | Projects; create one |
| `/set-up/projects/:id` | Companies on the project and their part; appoint, activate |
| `/set-up/projects/:id/companies/:participantId` | The company's people on the project and their roles |

`/set-up/projects/:id/structure` imports work packages and places from a CSV or Excel file: a
template (Excel, its code columns text), a preview with each problem by row and column or each code as it will be stored, then the import. It adds and
renames, never removes, and is for the host's administrator alone.

## Rules of the screens

- An invitation link is shown once, in the dialog that made it, with a button to copy it. It is kept
  in no cache and no address.
- The invited address is not stored, so "send again" asks for it.
- Every step that takes something away opens a dialog with one plain sentence saying what happens.
- Escape, the backdrop and the close button ask before they throw away what was entered. This is the
  shared dialog's behaviour, so every form has it; filter dialogs, which apply at once, do not.
  A send keeps what was typed across its steps, and each step asks for it.
- Cancel cannot be pressed while a change is on its way, so that a refusal is seen.
- On a phone a table stacks rather than squeeze, and a dialog shows every choice without a list that
  scrolls inside it. A long name wraps in the heading and is shortened in the breadcrumb.
- Appointing offers only the parts a company does not hold yet. Send again shows on another company's
  page for an administrator's invitation only.
- A refusal shows the words of its problem code. The server's own English text is not shown.
- English and Arabic; Arabic addresses people in the plural. Widths 390, 834 and 1440.
- Colours, type and spacing come from the tokens of the current look, by name.

## Roles

- The roles offered for a person come from
  `GET /v1/project-register/{projectId}/participants/{participantId}/assignable-roles`, which asks the
  write's own rules. Each listed seat says whether a role may be given, which may be removed and
  whether the person may be taken off.
- A role limited by discipline or location is given for all, or for the ones ticked: the person
  says which, and nothing is preselected. A place
  includes what is under it. A discipline covers its usual codes; a record under another code is
  outside the limit.

## What is not there yet

1. What may be done with one company or one invitation. Only what the company's members show is
   read; renewing to another address may still be refused, and the refusal says why.
2. One company or one project by id. The screens read the list and find it.
3. Removing a company from a project: it comes with the hand-over of records.

## The stage of a project

- The set-up page of a project shows where it stands and what the next stage opens. The same section
  is on the project's Home page while the reader may still move the stage, because the set-up pages
  open for the installation's administrator and auditor only, and a role that opens money, such as
  the employer's representative on tenders, cannot be given to oneself.
- The move is the one-time opening: a later stage and a reason, asked in a dialog that says it cannot
  be repeated. No record is picked; the change is recorded against the project itself, and the reason
  and the person are what justify it.
