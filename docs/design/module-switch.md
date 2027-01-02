# Switching a module off per installation

Each client has its own installation (L-059, L-060). A module the client does not need is switched
off by a setting: its pages and routes go, its work stops, its data stays.

## The setting

`MODULES_DISABLED` is a comma-separated deny list, read by the API, the relay and the worker. Give
every process of one installation the same value. Empty means every module is on except those
marked off by default (below), so a new module is on until a client turns it off. The source sits behind `ModuleSwitchSource` in `@pm/contracts`, so
a client copy can name the same modules in `client/modules.json` instead. There is one list:
naming modules in both places stops start-up. The API, the relay and the worker resolve it in one
function (`moduleSwitchesFor`).

`PRODUCT_MODULES` in `@pm/contracts` is the catalogue. Each module is **core** (with the reason) or
**switchable**, and lists its permission resources, its record types and what it `requires`.

| Core | Switchable |
| --- | --- |
| attachments, auth-session, contracts, health, module-switches, notifications, openapi, project-structure, responsibility, roster, signatures, tenancy, workflow | attendance, authority-approvals, blockers, document-control, forms, progress, quality, regulations (off by default), site, staff-documents, tendering |

Start-up stops, naming `MODULES_DISABLED` and the reason, for an empty or repeated entry, an
unknown id, a core module, or a module switched off while a module that requires it stays on. Each process logs the set it applied.

`requires` covers imports and the functional needs the designs state. Today: quality requires
document-control, because inspections check the drawing revision and the approved submittal, and
snags sit on drawing pins (design 04). It also requires forms, for its checklists. Tendering requires
contracts, because a tender sits under a main contract of the register. Authority approvals only links
softly to other modules, so it requires none. The programme requires progress, whose schedule rights
it uses, and blockers, which its look-ahead shows.

## Off by default

A module can be marked `offByDefault` in the catalogue, with the reason. It is off unless the
installation names it in `MODULES_ENABLED`, read by the same three processes. Naming any other
module there, or one that is also in the deny list, stops start-up.

`regulations` is the one such module. The reference is the owner's own research and is public
(L-072), but no permission of the authorities to republish their texts is recorded. An
installation, the demo included, switches it on only when the written permission that ADR-0008 H1
asks for is recorded (RULINGS §34).

## What off means

| Part | Behaviour |
| --- | --- |
| Code | The Nest module is not imported: no services, hooks or timers |
| Its routes | 404 `MODULE_DISABLED` for every caller, built from its controllers' metadata |
| Core routes on its records | The policy guard answers `MODULE_DISABLED` for its resources |
| Signed device ingest | 503 `MODULE_DISABLED` with `Retry-After: 3600` once the signature verifies, so the device keeps its events; everyone else gets the 404. Nothing is written. An address over its limit still gets 429, and an unreadable device secret 503 |
| Web | No navigation entry; a deep link says "Not part of this installation" |
| Events and schedules | See below |
| Data, grants, database roles | Unchanged |
| Retention, PDPL erasure, tenant export | **Ignore the switch.** They cover off modules too |
| Demo seed | Loads every module |

`GET /api/modules` is public and returns only the ids that are off. The web app waits for it and
shows an error with a retry if it fails. It never assumes that everything is on.

**Still to do: require a signed-in user** for `GET /api/modules` and for the answers of
switched-off routes, so that an outsider cannot learn what a client bought. It needs two things
first: the API turning a session into a principal (sign-in slice 2a-1), and the web using that
session instead of its own bearer token. Before both, the requirement would refuse every visitor.

## Events, schedules and timers

No module owns a consumer or a schedule yet, so nothing is parked. Start-up of the relay and the
worker **refuses** to switch off a module that owns a consumer, and the message says why. A test
fails when the first queue scheduler or cron job appears.

The module that brings the first one declares its off-behaviour and builds what that needs. Open
question to settle then: replaying a year of old events at switch-on may flood people with notices,
so parking needs a rule per event type: replay, rebuild the read model, or drop with a count.

Workflow timers of an off module are held, and at switch-on they fire marked as late. A late timer
never grants an approval by silence that the parties could not see coming: the same rule as for
timers whose owner lost access. It is not built here.

## Doors still to close

Core features can reach a module's records by record type. Each must ask `isRecordTypeEnabled`.
`apps/api/src/platform/modules/record-doors.ts` lists them (attachments, exports, My Work,
notifications, search, widgets). Notifications is **wired**: the planner plans nothing about an
off module's records, and the list and unread count leave the stored ones out. The others are
**open**. A test keeps the list complete and refuses "wired" without a test. The policy guard's resource check covers only routes with a permission.

## Adding a module

Add it to `PRODUCT_MODULES` and `REGISTRY`, move its permission resources out of
`resources-awaiting-a-module.ts`, give each web nav and route entry its `moduleId`, and
each consumer its `module`. Tests fail for a missing entry, an undeclared import of another module,
a permission resource the module does not list, or a page under the wrong module.

## Troubleshooting

A mistake in the client folder stops different processes. The relay and the worker read only
`settings.json` and `modules.json`, so a bad theme, label or logo stops the API (and the web build)
while they keep running. A bad module list stops all three.

`MODULE_DISABLED` means the installation has the module off. Check `GET /api/modules`, the
"module switches applied" log line of the API, and `modulesDisabled` in the relay and worker start
lines. To switch back on, remove the id from `MODULES_DISABLED` or `client/modules.json` and restart all
three.
