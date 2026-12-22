# Site mock-ups

Static pages for `docs/design/site-web.md`. All names and data are invented; photos are drawn stand-ins.

| Page | Screen |
| --- | --- |
| `report.html` | Daily report entry; `?state=offline` without a signal |
| `report-client.html` | The same report as the client and the consultant read it: counts only |
| `inspection.html` | Inspection request; `?state=result` is the consultant on site |
| `ncr.html` | NCR, cause and action; `?state=review` is the consultant deciding |

Add `?lang=ar` for Arabic and `?theme=dark` for the dark theme. Fonts load from `apps/web/node_modules` after `pnpm install`. `shots/` holds screenshots at 1440 and 390 px; `-first-screen` is what a phone shows before scrolling.

The style sheet, script and page helpers are in `../shared/`. All demo figures are in `data.py`. Edit it or `gen.py`, run `python3 gen.py && python3 check.py` in this folder (Python 3.12 or newer), then `pnpm format`. Do not edit the HTML by hand.
