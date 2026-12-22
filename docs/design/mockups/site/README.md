# Site mock-ups

Static pages for `docs/design/site-web.md`. All names and data are invented; photos are drawn stand-ins.

| Page | Screen |
| --- | --- |
| `report.html` | Daily report entry; `?state=offline` without a signal, `copied` after *Copy yesterday*, `weather` manual entry, `partly` a limited day, `gate` a refused work line |
| `report-client.html` | The same report as the client and the consultant read it: counts only; `?state=photo` opens a photo, `flag` the explanation of a photo flag; `countersign`, `countersign-sign` and `countersign-return` the consultant's decision |
| `inspection.html` | Inspection request, unanswered; `filled` answered; `result` and `answered` the consultant on site |
| `reports.html`, `inspections.html`, `ncrs.html` | The registers; `?state=filtered`, `empty`, `nomatch` |
| `conflict.html` | Offline conflict; `chosen` after picking a version, `second` the next difference, `deleted` a line deleted on the server, `done` the history entries |
| `ncr.html` | NCR, cause and action; `review` the consultant deciding, `review-back` sending back |

Add `?lang=ar` for Arabic and `?theme=dark` for the dark theme. Fonts load from `apps/web/node_modules` after `pnpm install`. `shots/` holds screenshots at 1440 and 390 px; `-first-screen` is what a phone shows before scrolling.

The style sheet, script and page helpers are in `../shared/`. All demo figures are in `data.py`. `parts.py` holds what every page shares; `gen.py` writes the records, `registers.py` and `conflict.py` their screens (`lists.css`). Edit them, run `python3 gen.py && python3 check.py` in this folder (Python 3.12 or newer), then `pnpm format`. `check.py` also runs `layout.cjs` (Node with Playwright): no element may be wider than its card or the page, phone cards stay centred, and a fixed decision bar never covers content. Do not edit the HTML by hand.
