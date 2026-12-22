# Document control mock-ups

Static pages for `docs/design/document-control-web.md`. All names and data are invented.

| Page | Screen |
| --- | --- |
| `register.html` | Drawing register |
| `submittals.html` | Submittal register with counts and preview |
| `review.html` | Reviewer's screen; `?state=stamp` is the stamp dialog, `?state=stamped` the state after it |
| `drawing.html` | One drawing, opened on a superseded revision |

Add `?lang=ar` for Arabic and `?theme=dark` for the dark theme. Fonts load from `apps/web/node_modules` after `pnpm install`; without it the system fonts are used. `shots/` holds screenshots at 1440 and 390 px.

The style sheet, script and page helpers are in `../shared/`. All demo figures are in `data.py`. The pages are generated: edit it, `gen.py` (screens) or `sheet.py` (the drawing), run `python3 gen.py && python3 check.py` in this folder (Python 3.12 or newer) and `pnpm format`. Do not edit the HTML by hand.
