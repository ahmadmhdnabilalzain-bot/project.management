# People mock-ups

Static pages for `docs/design/people-web.md`. All names and data are invented.

| Page | Screen |
| --- | --- |
| `work.html` | My Work of the main contractor; `?state=waiting` what others hold, `empty` |
| `work-consultant.html`, `work-client.html` | The same screen for the consultant and the client |
| `people.html`, `person.html` | The person list, and one person's documents; `?state=reveal` asks why a number is shown |
| `upload.html` | A renewal; `?state=checking`, `note` (the automatic check disagrees), `not_run` |
| `renewals.html`, `matrix.html` | The renewals calendar and the required-documents matrix |
| `people-host.html`, `renewals-host.html`, `matrix-host.html` | The client and consultant versions: counts and company documents |
| `attendance.html` | Who is on site; `?state=offline` with a silent gate reader |
| `review.html`, `manual.html`, `muster.html` | Exceptions (`?state=rejecting`), a manual entry (`saved`), the muster list |
| `attendance-host.html` | The counts the client and consultant read; `?state=partial` here and on `people-host.html` shows the line for people left out |
| `not-found.html` | What a party sees at a screen that is not theirs |

Add `?lang=ar` for Arabic and `?theme=dark` for the dark theme. Fonts load from `apps/web/node_modules` after `pnpm install`. `shots/` holds screenshots at 1440 and 390 px.

The style sheet, script and page helpers are in `../shared/`, the register and form styles in `../site/`, and the site figures come from `../site/data.py`. `data.py` holds the demo people; `work.py`, `documents.py` and `attendance.py` write their screens. Edit them, run `python3 gen.py && python3 check.py && node layout.cjs` in this folder (Python 3.12 or newer, Node with Playwright), then `pnpm format`. `check.py` fails if a client or consultant page names a person, or shows a trade count under the threshold. Do not edit the HTML by hand.
