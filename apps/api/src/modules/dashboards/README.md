# Dashboards

`GET .../dashboards/default` lists the widgets the caller may open. `GET .../widgets/{id}/data`
answers one. Design: `docs/design/dashboards-and-reports.md`.

## Adding the source of a widget

1. In the module that owns the data, write a `WidgetProvider` (`widget-provider.ts`). Read under
   the caller's seat, with the same visibility checks as the module's own list. Never an amount
   unless the widget is `CON`.
2. A count of people goes through `readDeployedHeadcount` of the roster, never a query of your
   own: it folds small cells.
3. Refine the widget's result shape in `@pm/contracts` if needed, and bump its version.
4. Add the source in `modules/widget-sources.ts`.
5. Add a session test for every party, the one that must see nothing included.

Until step 4 the widget answers `not_built`. It never shows an example number.

## My Work and ball in court

Both are in `platform/notifications/my-work`.

- W01 is what waits for the reader: their work items and the work sources' `waiting`.
- W02 is who holds each open record (ADR-0014 D7, design 02 §7.3): open `workflow_step` rows and
  the work sources' `held`. It names companies; it names a person only when that person is of
  the reader's own company (design 02 §7.3). Only a step assigns people.
- W01 and W02 share a gate (`platform/concurrency`): one person runs three at a time, and all
  people together as many as half the database pool (`DATABASE_POOL_MAX`), in one process. A
  read that waits five seconds is refused with 503 `SERVICE_UNAVAILABLE` and `Retry-After`.
- **Limit:** a read costs in proportion to the open records the reader may not open that stand
  before the ones they may, because only the record's describer decides, a hundred per call.
  With 20,000 such rows one read took 2.4 s (W01) and 3.7 s (W02) on a development machine; with
  200 rows 0.1 s.
- A record is listed only if its describer shows it to the reader. Row security narrows first;
  the describer is the one visibility rule.
- Both read page after page (`first-visible.ts`) until eleven visible records are found, so
  hidden rows never empty a card. A module that adds a work source writes both methods.

## When a widget is wrong or missing

- Missing from the dashboard: `widget-access.ts` names the three reasons (release, permission or
  switched-off module, commercial audience).
- `WIDGET_RESULT_INVALID` in the log: the source answered outside the shape. The log names the
  fields, never the values.
- The log line `Widget read` carries the widget, project, person and duration.

There is no cache yet. Every answer is read live.

## Which widgets a person sees

`DASHBOARD_TEMPLATES` in `@pm/contracts` names and orders the widgets of each party type. The
landing page is that list minus every widget the caller may not open (`widget-access.ts`). A
party type without a template gets an empty page. Stored view preferences (hide, reorder,
filters) are not built: they need the per-person row security that RULINGS §8 asks for.

## Register widgets (W05, W06, W07, W27) and the approval queue (W32)

Each is counted live, by the module that owns the records, in the caller's own request scope, and
narrowed by the same view rule as that register's list. The design's class R (a stored count) is not
used: with 5,000 records an answer takes under 100 ms, and a stored count would need one per reader
to honour row security. W32 is My Work without the work that modules add themselves: only steps of
the approval engine.

A widget that shows more than its register is a fault. To check one, compare its figures with the
list route of the register as the same person; `dashboards.registers.session.integration.test.ts`
does this for each party.

## Short lists: meetings and actions (W22), blocking issues (W35), claim status (W14)

Each shows at most five records and says when there are more. The module that owns the records
reads them with the caller's own seat: W22 the meetings whose attendee rows name the reader and the
actions row security gives their company, W35 the blocker register's own visibility and query, W14
the unpaid claims, the one due longest ago first. W14 carries no amount, because its strict result
shape has no place for one.

## A source whose register decides more than the permission

Holding a permission is not always enough for the list behind it. The payment claim register
decides on the project as a whole, so a seat limited to a discipline or a place is refused there
although it holds `ipc:view`. Such a source states the register's decision as `admits`, and a
caller it refuses is not offered the widget at all. Check this for every new source: compare the
widget with the register's route for a limited seat.

To add or check a source that reads tables, go through `scopedWidget` (`scoped-widget.ts`): it is
the one place that binds the request scope for widgets.

## Inspection requests (W07)

Counted with the inspection register's own filter and shown status, so the client reads a redrafted
request as it was last sent. Material inspections are not built, and a seat that holds only
`mir:view` is not offered the widget.

## Labour by company and trade (W19)

The source is the attendance module's `headcount.widget.ts`: the numbers of `GET
attendance/headcount` with company and trade names on them, and without the caller's own live
counts. It needs `attendance_headcount:view` only. The database folds a company-and-trade cell of
fewer than five people and leaves a small presence number out (`roster_deployed_headcount`,
`attendance_presence_counts`). A figure that looks wrong is wrong in the headcount route too:
start there.
