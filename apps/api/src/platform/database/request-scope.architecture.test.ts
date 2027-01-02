import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Row security trusts the party settings of a request scope as they come, so the code that may
 * bind them is a reviewed list. Adding a file here is a security decision: say why.
 */
const SOURCE = fileURLToPath(new URL('../../', import.meta.url));

const WITH_SCOPE_CALLERS = [
  // Handover: both controllers bind the participant scope the session built, unchanged. The file
  // resolver binds tenant and project of the record scope; the provider is compared in code.
  'modules/handover/closeout-item.controller.ts',
  'modules/handover/closeout.attachments.ts',
  'modules/handover/handover.controller.ts',
  // Provisioning of the hosted demo: refuses any other installation, and binds the demo project and
  // its employer, both read from the participant rows, never anything from a request.
  'demo-host/seed-records.ts',
  // The mechanism itself.
  'platform/database/database.ts',
  // Forwards to the process's database; it builds no scope.
  'platform/database/deferred-database.ts',
  'platform/database/scope-transaction.ts',
  'platform/database/tenant-transaction.ts',
  // Tenant and project of the route; writes add the acting organisation (see below).
  'modules/attendance-devices/attendance-device.service.ts',
  // System contexts: device ingest, a job, the timer sweeper. No user, so no party binding.
  'modules/attendance-devices/attendance-ingest.service.ts',
  // Device ingest while attendance is off: reads the one device its key names, writes nothing.
  'modules/attendance-devices/disabled-ingest.service.ts',
  'modules/attendance-devices/ingest-audit.ts',
  // The events granted to the principal's organisation on the route's project.
  'modules/attendance-events/attendance-event.list.ts',
  // The event a co-signing targets, and the person put back on a stored answer: both as the
  // principal's organisation.
  'modules/attendance-events/attendance-event.resource.ts',
  'modules/attendance-events/attendance-entry.service.ts',
  // Presence counts by company: tenant and project of the route and no party. It calls one definer
  // function, which returns company ids and numbers under the small-count rule.
  'modules/attendance-presence/presence.counts.ts',
  // Presence, muster, late, absent and manpower: the principal's organisation on the route's project.
  'modules/attendance-presence/presence.read.ts',
  // The AI switch of a project, class WSH: the tenant of the principal and the project of the
  // route, which only the host's administrator reaches. No party binding.
  'modules/assistant/settings/settings.service.ts',
  // The assistant: a person's own conversations and the switches, in the scope the seat factory
  // built for the route's project, unchanged.
  // The reservation holds the project's own switch, whose row is visible only in the project's
  // scope: tenant and project of a question the guard has already admitted.
  'modules/assistant/budget/budget.service.ts',
  'modules/assistant/chat/ask.service.ts',
  'modules/assistant/chat/conversation.service.ts',
  // The assistant's read tools: the scope of the question, which is that same seat scope.
  'modules/blockers/blocker.assistant-tool.ts',
  'modules/quality/inspections/inspection.assistant-tool.ts',
  // Files are class WSH: tenant and project of the route (the orphan sweep takes them from the
  // storage key). No party binding: the parent record's permissions decide who reaches a file.
  'modules/attachments/attachment.repository.ts',
  // The attachment sweeper's own login: tenant and project of a storage key, to ask a definer
  // function for that file's status. No party binding, and the login reads no finished row.
  'modules/attachments/sweeper/orphan-lookup.store.ts',
  // The rescan job: each project of the installation's one tenant in turn, and each of its
  // companies for that company's own waiting files. It reads ids only.
  'modules/attachments/attachment.waiting.ts',
  // A visit's files, and a reader's own seat as every notification describer binds it.
  'modules/authority-approvals/casting/casting-window.controller.ts',
  'modules/authority-approvals/charges/charge.controller.ts',
  'modules/authority-approvals/inspections/inspection.attachments.ts',
  'modules/authority-approvals/inspections/inspection.controller.ts',
  'modules/authority-approvals/inspections/inspection.describe.ts',
  // The notices of a visit's period: the listed project's own scope, no company.
  'modules/authority-approvals/inspections/visit-notice.job.ts',
  // A penalty's notice: whether the visit takes it and who may read it, inside one project.
  'modules/authority-approvals/penalties/penalty.attachments.ts',
  // Penalties: each route opens its own transaction in the request's scope, party included.
  'modules/authority-approvals/penalties/penalty.controller.ts',
  'modules/authority-approvals/refresh-requirements.job.ts',
  // The register: the scope of the request's own project, as the controller resolved it.
  'modules/authority-approvals/register/authority-profile.service.ts',
  'modules/authority-approvals/register/authority.attachments.ts',
  'modules/authority-approvals/register/authority.controller.ts',
  // A reader's own seat, as every notification describer binds it.
  'modules/authority-approvals/register/authority.describe.ts',
  // The register binds the tenant and project of the route and the organisation of the principal.
  'modules/blockers/blocker.controller.ts',
  // A notification reader's blockers, in the scope the seat factory built for that reader.
  'modules/blockers/blocker.describe.ts',
  // A file of a blocker is as private as the blocker: its resolver reads under the request.
  'modules/blockers/blocker.attachments.ts',
  // The path of the location a raise names, for the permission check: tenant and project only.
  'modules/blockers/blockers.module.ts',
  // Both bind the participant scope the session built for the route's project, unchanged.
  // Chat binds the scope the seat factory built for the signed-in person, whole (class MBR).
  'modules/chat/chat.controller.ts',
  // A conversation is shown to a member only: bound to the reader's own seat, from the seat factory.
  'modules/chat/chat.describe.ts',
  // Who is told of a message is read as its sender: user and seat from the signed event.
  'modules/chat/chat.notifications.ts',
  'modules/contracts/contract-date.controller.ts',
  'modules/contracts/contract-money.controller.ts',
  'modules/contracts/contract.controller.ts',
  // Provisioning of the demo contracts: binds the demo project and each contract's employer, both
  // read from the participant rows, never anything from a request.
  'modules/contracts/demo-seed.ts',
  // Provisioning of the demo roster: binds the demo project and the holder it derived from the
  // participant rows, never anything from a request.
  'modules/roster/demo-seed.ts',
  // The headcount: tenant and project of the route, no party, so no named row can be read.
  'modules/roster/roster.headcount.ts',
  // The holder's own roster: the principal's organisation on the route's project.
  'modules/roster/roster.service.ts',
  // A company's own papers: each binds the organisation of the company route the guard allowed.
  'modules/staff-documents/company-document.service.ts',
  // Reads across one company's papers, in that company's scope from the company guard.
  'modules/staff-documents/company-watch.service.ts',
  // One document's number, after the document service has found it in the same company scope.
  'modules/staff-documents/person-document-reveal.ts',
  'modules/staff-documents/person-document.service.ts',
  'modules/staff-documents/person-record.service.ts',
  // Provisioning of the demo company documents: binds the holder it derived from the participant
  // rows, never anything from a request.
  'modules/staff-documents/demo-seed.ts',
  // The stage gate: tenant and project of a resource `decide` has already allowed, reads only, no
  // party binding.
  'platform/authz/project-stage-reader.ts',
  // Removing a company: the participant scope the session built for the route's project, unchanged.
  'modules/tenancy/participant-removal.controller.ts',
  // Tenant and project of an appointment already read under the tenant, no party binding: a
  // change of status may meet a stage guard, which writes the project's stage history.
  'modules/tenancy/services/participant.service.ts',
  // The project-stage routes: tenant and project of the route the guard allowed, no party binding.
  'platform/project-stages/project-stage.service.ts',
  // Submittals, class GRT: tenant and project of the route, and the principal's organisation.
  'modules/document-control/submittals/submittal-draft.service.ts',
  // A notification reader's submittals, in the scope the seat factory built for that reader.
  'modules/document-control/submittals/submittal.describe.ts',
  // The work packages a submittal may name: tenant and project of the route, own organisation.
  'modules/document-control/submittals/work-package-choices.ts',
  // The signatures of one submittal: tenant, the route's project and the principal's company.
  'modules/document-control/submittals/submittal-signature.service.ts',
  // Files on a revision: tenant and project of the record scope, and the principal's organisation.
  'modules/document-control/submittals/submittal-attachments.ts',
  // After a refused submit: asks again for queued copies, in the request's own scope.
  'modules/document-control/submittals/submittal-copy-requests.ts',
  // Contacts and sends, private to one company: the scope the session built for the route's
  // project, unchanged.
  'modules/document-control/sends/send.service.ts',
  // Erasure of retired contacts, one company at a time.
  'modules/document-control/sends/contact-erasure.ts',
  // Limits of exports: the company's other projects, each counted in that company's scope.
  'modules/exports/export.limits.ts',
  // Cleanup of exports, one company at a time.
  'modules/exports/export.cleanup.ts',
  // The handover marker, in the scope of the company the send acts as.
  'modules/document-control/sends/send.consumer.ts',
  // Closing out review points: the scope of the route, as markup takes it.
  'modules/document-control/closeout/closeout.service.ts',
  // Markup and comments: the scope of the route and the organisation of the principal.
  'modules/document-control/markup/markup.service.ts',
  'modules/document-control/notes/drawing-notes.service.ts',
  // Drawings: tenant and project of the route and the organisation of the principal.
  'modules/document-control/register/drawing.service.ts',
  // Invitations: the organisation an invitation is for (checked to be a login organisation of the
  // tenant) or, when one is accepted, the one stored on the live invitation. It reaches that
  // organisation's person data key. The company routes give the first value: the company named in
  // the path, which the policy guard lets only that company's administrator or the host's reach.
  'modules/tenancy/services/user.service.ts',
  // The structure import, an operator's command: the tenant of the installation and the project
  // named by its code on the command line, no party binding. Nothing from a request.
  'installation-setup/structure/import-structure.ts',
  // Removing a member of a company: for each live seat of that person, the tenant and project of
  // the seat and the company named in the path, which the policy guard lets only that company's
  // administrator or the host's reach. Reads open work items only.
  'modules/tenancy/services/open-review-steps.ts',
  // One person's feed: binds the principal's organisation and own user key (see below).
  'modules/platform/notifications/feed/notification-feed.ts',
  // My Work: the scope the seat factory built for the principal, one project at a time.
  'modules/platform/notifications/my-work/my-work.service.ts',
  // Demo provisioning of the chart: the demo tenant and project of the provisioning caller, no
  // party binding.
  'modules/platform/org-chart/demo-seed.ts',
  // The chart: tenant and project of the route and the organisation of the principal.
  'modules/platform/org-chart/org-chart.controller.ts',
  // Demo provisioning binds the demo project and the main contractor, nothing from a request.
  'modules/platform/responsibility/demo-seed.ts',
  // The matrix: tenant and project of the route and the organisation of the principal.
  'modules/platform/responsibility/responsibility.controller.ts',
  // Tenders: binds the scope the session built for the route's project, unchanged.
  'modules/tendering/tendering.controller.ts',
  // The same scope, built by the same `tenderRequest`, for the tender's invitations and package.
  'modules/tendering/invitations/invitation.controller.ts',
  'modules/tendering/package/package.controller.ts',
  'modules/platform/workflow/timer-sweeper.ts',
  // Progress: tenant and project of the route, no party binding (its tables are project scoped).
  // Reads the caller's participation and the leaf's attributes for the route guard, which has
  // therefore checked that the organisation takes part before the read service runs.
  'modules/progress/baseline/baseline.controller.ts',
  'modules/progress/baseline/import.controller.ts',
  'modules/progress/baseline/import.files.ts',
  'modules/progress/plan.resource.ts',
  // Location names: tenant and project of the route, after the route's permission or, at set-up,
  // the check that the caller's company sees the project. No party, so nothing owned is read.
  'modules/project-structure/location-list.ts',
  'modules/progress/progress-read.service.ts',
  'modules/progress/progress-widgets.ts',
  'modules/progress/progress.scope-loader.ts',
  // Milestones and delay alerts: routes bind after their guard, the job and the recipients are a
  // system context without a party; all their tables are project scoped.
  'modules/progress/alerts/alert-evaluation.ts',
  'modules/progress/alerts/alert-read.service.ts',
  'modules/progress/alerts/alert-readers.ts',
  'modules/progress/alerts/alert.describe-record.ts',
  'modules/progress/milestones/milestone.controller.ts',
  // The S-curve: its read runs after the route guard, like the overview; the nightly reconcile is a
  // system job without a party, and its one table is project scoped.
  'modules/progress/series/series-read.service.ts',
  'modules/progress/series/series-reconcile.ts',
  'modules/progress/weight-set.controller.ts',
  // Site: tenant and project of the route. Weather and manual entries add the acting organisation
  // of the authenticated principal (see below); ingest is a system context with no party binding.
  // Meetings: tenant and project of the route with the principal's organisation; "my meetings"
  // binds the same for each project where that organisation has a live seat.
  // A notification reader's inspections, in the scope the seat factory built for that reader.
  'modules/quality/inspections/inspection.describe.ts',
  // A notification reader's non-conformance reports, in the scope built for that reader.
  'modules/quality/ncr/ncr.describe.ts',
  // Non-conformance reports: the scope of the request, as the guard built it from the seat.
  'modules/quality/ncr/ncr.controller.ts',
  'modules/quality/ncr/ncr-cost.controller.ts',
  // Work inspections: the scope of the request, as the guard built it from the seat.
  'modules/quality/inspections/inspection.controller.ts',
  // Checking signatures: the scope of the request, as the guard built it from the caller's seat.
  'modules/signatures/services/signature-checks.ts',
  'modules/signatures/services/step-challenge.commands.ts',
  'modules/site/meetings/meeting-generation.ts',
  'modules/site/meetings/meeting-screen.service.ts',
  'modules/site/meetings/meeting.service.ts',
  'modules/site/minutes/minutes.service.ts',
  'modules/site/meetings/my-meetings.service.ts',
  'modules/site/site-settings.service.ts',
  'modules/site/weather/weather-entry.service.ts',
  'modules/site/weather/weather-ingest.service.ts',
  'modules/site/weather/weather.service.ts',
  // An event consumer: tenant and project of the verified envelope. No user, so no party binding.
  'platform/events/consumers/run-consumer.ts',
  // Installation-wide key jobs: one scope per holding organisation, never one from a request.
  'platform/crypto/key-holders.ts',
  // Runs the key row and the work in the scope of an already authorised request: the project of
  // the route, or the full scope its caller hands it, after checking that the tenant matches.
  'platform/idempotency/idempotency.service.ts',
  // Search: the scope of the signed-in caller as the guard set it, company and seat included.
  'modules/search/search.service.ts',
  // Tenant and project of the route, no party binding. Changing and previewing a pattern check
  // first that the caller's organisation is the project's main contractor.
  'platform/numbering/numbering-scheme.service.ts',
  // Drawings: reads the drawing a route is decided on, in the principal's own scope.
  'modules/document-control/register/drawing.resource.ts',
  // Drawing files: the scope the attachment policy passes, with the principal's organisation.
  'modules/document-control/register/drawing.attachments.ts',
  // The demo drawings: the holder of each sheet, derived from the participant rows.
  'modules/document-control/pins/pins.controller.ts',
  'modules/document-control/register/demo-seed.ts',
  'modules/document-control/register/drawing-print.service.ts',
  // Issues published drawings to a company that became active: one scope per originating company,
  // read from the drawings of the project the signed event names, and only while it is active.
  'modules/document-control/register/issue-on-activation.consumer.ts',
  // Shares submittals with a company that became active: one scope per active company of the
  // project the signed event names, each only passing on what that company originated.
  'modules/document-control/submittals/readers-on-activation.consumer.ts',
  // The demo submittals: the demo project and the company of each seeded person, both from the
  // provisioning caller, nothing from a request.
  // Requests for information: each binds the company that acts or reads, under its grants.
  'modules/document-control/rfis/demo-seed.ts',
  'modules/document-control/rfis/rfi.attachments.ts',
  'modules/document-control/rfis/rfi.describe.ts',
  'modules/document-control/rfis/rfi.notifications.ts',
  // The register as the screen and its export read it: tenant, project and the caller's company.
  'modules/document-control/rfis/rfi.list.ts',
  'modules/document-control/rfis/rfi.service.ts',
  // Shares requests with a company that became active: each active company passes on only what
  // it asked itself.
  'modules/document-control/rfis/readers-on-activation.consumer.ts',
  'modules/document-control/submittals/demo-seed.ts',
  // An operator restarting one stuck copy: the scope of the company that asked for it, read from
  // the outbox. Once that is purged the operator, who holds both database logins, names project and
  // company; the job's row policy still lets only the file's own company restart it. Audited.
  'processes/copy-restart.ts',
  // Who is told of a meeting: the scope of the company that acted, named by the signed event, to
  // read the invited. It holds the record; nothing is written.
  'modules/site/meetings/meeting.recipients.ts',
  // A notification reader's meetings, in the scope the seat factory built for that reader.
  'modules/site/meetings/meeting.describe.ts',
  // Variations: each route binds the scope the seat factory built for the caller.
  'modules/variations/variation.controller.ts',
  'modules/variations/variation-money.controller.ts',
  'modules/variations/deviation/deviation.controller.ts',
  'modules/variations/deviation/deviation-cost.controller.ts',
  'modules/variations/variation.describe.ts',
  'modules/variations/deviation/deviation.describe.ts',
  // Payment claims: each route binds the scope the seat factory built for the caller.
  // Exports. The routes bind the scope the session built; the worker binds the scope that
  // `principalFor` builds from the requester's seat, read again when the job runs.
  'modules/exports/export.service.ts',
  // The claim list for an export, in the seat's scope as it is given.
  'modules/payment-claims/payment-claim.export.ts',
  'modules/payment-claims/payment-claim.controller.ts',
  // A notification reader's claims, in the scope the seat factory built for that reader.
  'modules/payment-claims/payment-claim.describe-record.ts',
  // Who is told of a claim: the scope of the contractor the signed event names; only reads.
  'modules/payment-claims/payment-claim.notifications.ts',
  // Due notices: the claimant of the listed claim, or its employer while the claimant is
  // suspended. Both come from the database.
  'modules/payment-claims/payment-claim.reminder.job.ts',
  // Acts as each main contractor, read from the contract register, to grant its own claims.
  'modules/payment-claims/readers-on-activation.consumer.ts',
  // The demo claims: the companies of the demo contracts, never anything from a request.
  'modules/payment-claims/demo-seed.ts',
  // Passes the amount of a fine to a company that became active: one scope per company that may
  // have typed it, read from the penalties of the project the signed event names.
  'modules/authority-approvals/penalties/amount-readers.consumer.ts',
];

const PARTY_BINDING_FILES = [
  // The limits count, and the cleanup deletes, one company's export jobs at a time.
  'modules/exports/export.limits.ts',
  'modules/exports/export.cleanup.ts',
  // Compares the acting company with the item's provider; binds no party itself.
  'modules/handover/closeout.attachments.ts',
  // The provisioning of the hosted demo, as above.
  'demo-host/seed-records.ts',
  'modules/auth-session/domain/participation.ts', // the factory
  'platform/database/scope-transaction.ts',
  // The assistant: the seat scope the factory built, typed and passed on; the company a
  // conversation is stored for is read from it, never from the request.
  'modules/assistant/chat/ask.service.ts',
  'modules/assistant/chat/asker.ts',
  'modules/assistant/chat/chat.controller.ts',
  // Rebinds the party inside a transaction. Who imports it is the list `PARTY_REBINDERS`.
  'platform/database/party-binding.ts',
  // Acts as the company a host is removing, to take back what only that company could decide.
  // The company and appointment are the rows the host check read, never a request value.
  'platform/grants/departure-take-back.ts',
  // Builds that binding from the appointment being removed.
  'modules/tenancy/services/participant-removal.service.ts',
  // Puts the principal's organisation into the idempotency scope, never one from the request.
  // The export job acts for the company of the person who asked (`actingAs`); the event is
  // written with their job, in their own scope. The list itself is read in the factory's scope.
  'modules/exports/export.consumer.ts',
  'modules/forms/idempotent-create.ts',
  // Gives the idempotency service the principal's organisation, never one from the request.
  'modules/document-control/register/drawing.controller.ts',
  // Binds the organisation of the principal, never one from the request.
  'modules/document-control/register/drawing.service.ts',
  // Passes on the principal's organisation its caller gave it.
  'platform/idempotency/idempotency.service.ts',
  // Binds the organisation of the principal the factory built, never one from the request.
  'modules/attendance-devices/attendance-device.service.ts',
  // Puts the principal's organisation into the idempotency scope of a resume, never one from the
  // request.
  'modules/attendance-devices/attendance-device.controller.ts',
  // The reader of attendance events: the principal's organisation.
  'modules/attendance-events/attendance-event.list.ts',
  // Entries typed by hand and their co-signing: the principal's organisation, never a request value.
  'modules/attendance-events/attendance-event.resource.ts',
  'modules/attendance-events/attendance-entry.service.ts',
  // Presence reads bind the organisation of the principal, never one from the request.
  'modules/attendance-presence/presence.read.ts',
  // Binds the organisation of the principal the factory built, never one from the request.
  'modules/blockers/blocker.controller.ts',
  // Files of a visit: the same, and only its host adds them.
  'modules/authority-approvals/inspections/inspection.attachments.ts',
  // A penalty's notice: the company the attachment layer took from the principal.
  'modules/authority-approvals/penalties/penalty.attachments.ts',
  // Files of an authority requirement: the company the attachment layer took from the principal.
  'modules/authority-approvals/register/authority.attachments.ts',
  // Files of a blocker: the company the attachment layer took from the principal, never a
  // request value.
  'modules/blockers/blocker.attachments.ts',
  // Binds the organisation of the authenticated principal, nothing from the request: on reads
  // and edits directly, on create through the idempotency transaction.
  'modules/document-control/submittals/submittal-draft.service.ts',
  'modules/document-control/submittals/submittal-signature.service.ts',
  'modules/document-control/submittals/submittal.commands.ts',
  // Reads with the organisation of the authenticated principal.
  'modules/document-control/submittals/work-package-choices.ts',
  // Passes on the company the attachment service took from the principal.
  'modules/document-control/submittals/submittal-attachments.ts',
  // The chart binds the organisation of the principal, never one from the request.
  'modules/platform/org-chart/org-chart.controller.ts',
  // The matrix binds the tenant and project of the route and the organisation of the principal.
  'modules/platform/responsibility/responsibility.controller.ts',
  // Binds the demo main contractor the provisioning caller names.
  'modules/platform/responsibility/demo-seed.ts',
  // Binds the organisation and user of the authenticated principal, nothing from the request.
  'modules/platform/notifications/feed/notification-feed.ts',
  // Names the columns it compares with the setting; binds nothing.
  'platform/crypto/person-data-keys.ts', // names the setting it demands; binds nothing
  'platform/crypto/person-key-material.ts', // reads the setting to demand it; binds nothing
  'platform/crypto/key-holders.ts',
  // The engine's own columns and the scope it is handed; it takes no scope from a caller's input.
  'modules/platform/workflow/service-support.ts',
  'modules/platform/workflow/persistence/schema/timer-tables.ts',
  'modules/platform/workflow/persistence/row-writers.ts',
  'modules/platform/workflow/persistence/instance-repository.ts',
  'modules/platform/workflow/timer-sweeper.ts',
  // Attachments on grant-protected records: the company is always the authenticated principal's
  // (`caller.principal.orgId`), passed down and carried on the row; never a request value.
  'modules/attachments/attachable-record-registry.ts',
  'modules/attachments/attachment.controller.ts',
  'modules/attachments/attachment.repository.ts',
  'modules/attachments/attachment.service.ts',
  'modules/attachments/attachment.waiting.ts',
  'modules/attachments/parent-record-access.policy.ts',
  // Puts the principal's organisation into the idempotency scope, never one from the request.
  // The nightly job binds each company of the installation in turn, from the participants table.
  'modules/site/meetings/meeting-generation.ts',
  'modules/site/meetings/meeting.commands.ts',
  // Meetings are readable by record grant: these bind the principal's organisation, never one
  // from the request.
  'modules/site/meetings/meeting-screen.service.ts',
  'modules/site/meetings/meeting.service.ts',
  'modules/site/minutes/minutes.service.ts',
  'modules/site/meetings/my-meetings.service.ts',
  // Reads the organisation and participant of the seat scope the session built, to name the
  // actor. It binds that scope unchanged: nothing from headers or body.
  'modules/platform/workflow/step-decision.commands.ts',
  // Manual weather entries belong to one organisation: these bind the principal's, so the row
  // policies decide which entries it reads and writes. Nothing comes from the request.
  'modules/site/weather/weather-entry.service.ts',
  'modules/site/weather/weather.service.ts',
  // The demo contracts: the employer of each contract, derived from its participant rows.
  'modules/contracts/demo-seed.ts',
  // The demo roster: the holder of each demo company, derived from its participant rows.
  'modules/roster/demo-seed.ts',
  // Binds the company of a company route, never a value of the request.
  'modules/staff-documents/company-actor.ts',
  // The demo company documents: the holder of each, derived from its participant rows.
  'modules/staff-documents/demo-seed.ts',
  // Binds the organisation of the authenticated principal, never one from the request. The
  // controller hands the same scope to the idempotency service.
  'modules/roster/roster.service.ts',
  // Invitations: see the reason in the list of scoped transactions above.
  'modules/tenancy/services/user.service.ts',
  // Removing a member: see the reason in the list of scoped transactions above.
  'modules/tenancy/services/open-review-steps.ts',
  // The drawing resolvers bind the principal's organisation to read the drawing they decide on.
  'modules/document-control/register/drawing.resource.ts',
  // The demo drawings: the holder of each sheet, derived from the participant rows.
  'modules/document-control/pins/measure-sheets.consumer.ts',
  'modules/document-control/pins/pins.controller.ts',
  'modules/document-control/register/demo-seed.ts',
  'modules/document-control/register/drawing-print.service.ts',
  // The demo submittals: the company of each seeded person, from the provisioning caller.
  // Requests for information: each binds the company that acts or reads, under its grants.
  'modules/document-control/rfis/demo-seed.ts',
  'modules/document-control/rfis/rfi.attachments.ts',
  'modules/document-control/rfis/rfi.notifications.ts',
  // The register as the screen and its export read it: tenant, project and the caller's company.
  'modules/document-control/rfis/rfi.list.ts',
  'modules/document-control/rfis/rfi.service.ts',
  // Acts as each active company of the project: only the company that asked may pass a request on.
  'modules/document-control/rfis/readers-on-activation.consumer.ts',
  'modules/document-control/submittals/demo-seed.ts',
  // A send acts as the company the signed event names, as the other document jobs do.
  'modules/document-control/sends/send.consumer.ts',
  // The count of a company's sends over its other projects, one scope each.
  'modules/document-control/sends/send.service.ts',
  // Erasure of retired contacts: each company of each project in turn, from the participant rows.
  'modules/document-control/sends/contact-erasure.ts',
  // A job on rows protected by grants acts as the company its signed event names.
  'platform/events/consumers/outside-effect.ts',
  // Acts as the company of its signed event, to copy a file that company added.
  'platform/documents/jobs/canonical-copy.consumer.ts',
  // Acts as the company of its signed event, to read the text of a file that company added.
  'platform/documents/jobs/document-text.consumer.ts',
  // The same, to read the scanned pages of a file that company added.
  'platform/documents/jobs/document-ocr.consumer.ts',
  // Acts as the company of its signed event, to make the PDF of a drawing that company added.
  'platform/documents/jobs/dxf-conversion.consumer.ts',
  // Acts as the company of its signed event, which asked for the document in its own act.
  'platform/documents/jobs/document-render.consumer.ts',
  // Acts as the company the job was made for, and can only put that job back in the queue, a few
  // times at most. Whoever asks has shown that they may read the document.
  'platform/documents/jobs/render-again.ts',
  // Acts as each originating company, whose ID it reads from the drawings, never from the event:
  // only an originator may pass its record on.
  'modules/document-control/register/issue-on-activation.consumer.ts',
  // Acts as each active company of the project, read from the participants: only the originator
  // of a submittal may pass it on.
  'modules/document-control/submittals/readers-on-activation.consumer.ts',
  // The operator's copy restart: see the reason in the list of scoped transactions above.
  'processes/copy-restart.ts',
  // The acting company of the signed event: see the list of scoped transactions above.
  'modules/site/meetings/meeting.recipients.ts',
  // Payment claims: see the reasons in the list of scoped transactions above. The controller only
  // passes the seat factory's scope on, so it is not listed here.
  'modules/payment-claims/payment-claim.notifications.ts',
  'modules/payment-claims/payment-claim.reminder.job.ts',
  'modules/payment-claims/readers-on-activation.consumer.ts',
  'modules/payment-claims/demo-seed.ts',
  // Acts as the company that typed the amount: only the originator may pass it on.
  'modules/authority-approvals/penalties/amount-readers.consumer.ts',
];

/** Who may act as another company than the caller's inside a transaction. */
const PARTY_REBINDERS = ['platform/grants/departure-take-back.ts'];

/**
 * Who may reach the take-backs, which run in the leaving company's scope: the removal calls them,
 * and a module registers what it takes back or counts.
 */
const TAKE_BACK_USERS = [
  'modules/blockers/blockers.module.ts',
  'modules/document-control/document-control.module.ts',
  'modules/document-control/submittals/submittal-departure.ts',
  'modules/quality/quality.module.ts',
  'modules/tenancy/services/participant-removal.service.ts',
  'modules/tenancy/tenancy.module.ts',
];

/**
 * `set_config` whose setting name is not a literal outside `app.`, or a `SET app.*` statement:
 * only `platform/database` binds request settings (RULINGS §2).
 */
const RAW_APP_SETTING = /set_config\((?!\s*'(?!app\.))|\bset\s+(local\s+|session\s+)?app\./i;

const APP_SETTING_EXCEPTIONS = [
  // Names which system writer the grant triggers are dealing with, not a request scope.
  'platform/grants/system-writer.ts',
];

function filesMatching(pattern: RegExp): string[] {
  return readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !/\.test(-support)?\.ts$/.test(name))
    .filter((name) => pattern.test(readFileSync(join(SOURCE, name), 'utf8')))
    .map((name) => relative(SOURCE, join(SOURCE, name)).replaceAll('\\', '/'))
    .sort();
}

describe('who may bind a request scope', () => {
  it('only reviewed files open a scoped transaction', () => {
    expect(filesMatching(/\bwithScope(<[^(]*)?\(/)).toEqual([...WITH_SCOPE_CALLERS].sort());
  });

  // Acting as another company is rarer still than opening a scope.
  it('only reviewed files rebind the party of a transaction', () => {
    expect(filesMatching(/(?:from|import\()\s*'[^']*\/party-binding(?:\.js)?'/)).toEqual(
      PARTY_REBINDERS,
    );
  });

  it('only reviewed files reach the take-backs of a departing company', () => {
    expect(filesMatching(/(?:from|import\()\s*'[^']*\/departure-take-back(?:\.js)?'/)).toEqual(
      TAKE_BACK_USERS,
    );
  });

  // The list of writers, and the worker's job that files a generated file.
  it('only reviewed files name the writer of generated files', () => {
    expect(filesMatching(/file_generator/)).toEqual([
      'platform/documents/jobs/canonical-copy.consumer.ts',
      'platform/documents/jobs/document-render.consumer.ts',
      'platform/documents/jobs/dxf-conversion.consumer.ts',
      'platform/grants/grant-roles.ts',
    ]);
  });

  it('only platform/database sets an app.* setting by hand', () => {
    const outside = filesMatching(RAW_APP_SETTING).filter(
      (file) => !file.startsWith('platform/database/'),
    );
    expect(outside).toEqual(APP_SETTING_EXCEPTIONS);
  });

  it.each([
    ["select set_config('app.project_id', :id, true)", true],
    ['select set_config(:name, :value, true)', true],
    ["set local app.party_org_id = '1'", true],
    ["select set_config('lock_timeout', :value, true)", false],
  ])('recognises a raw app setting in %s', (source, expected) => {
    expect(RAW_APP_SETTING.test(source)).toBe(expected);
  });

  it('only the factory and the engine name the party bindings', () => {
    expect(filesMatching(/\b(partyOrgId|principalKeys)\b/)).toEqual(
      [...PARTY_BINDING_FILES].sort(),
    );
  });
});
