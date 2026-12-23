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

## Rules of the screens

- An invitation link is shown once, in the dialog that made it, with a button to copy it. It is kept
  in no cache and no address.
- The invited address is not stored, so "send again" asks for it.
- Every step that takes something away opens a dialog with one plain sentence saying what happens.
- A refusal shows the words of its problem code. The server's own English text is not shown.
- English and Arabic; Arabic addresses people in the plural. Widths 834 and 1440.
- Colours, type and spacing come from the tokens of the current look, by name.

## What the server does not yet say

Listed rather than worked around. Until then the screen shows the server's refusal.

1. Which roles a company may give on an appointment. Without it no screen can offer a role list, so
   seating a person and giving a role wait for it.
2. What may be done with one company or one invitation (renew to another address, invite an
   administrator). Only the company's own case is read from its members.
3. One company or one project by id. The screens read the list and find it.
4. A reason code for each refusal of these routes: most arrive as `FORBIDDEN` or `CONFLICT`.
5. Removing a company from a project (no route).
