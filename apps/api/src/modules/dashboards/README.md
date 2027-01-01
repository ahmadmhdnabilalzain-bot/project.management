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
