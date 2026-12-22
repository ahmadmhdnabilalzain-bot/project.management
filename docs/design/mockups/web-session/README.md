# Web on the server session: screenshots

Pictures of the built screens (P-WEB2) at device scale 2, taken by
`apps/web/e2e/session-pages.spec.ts` over its fake API with synthetic data.
Retake them with `SCREENSHOT_DIR=<folder> pnpm --filter @pm/web e2e`. The run writes every screen in both
languages, both themes and both widths; a selection is kept here.

The `step-up-*` pictures are sheets: English then Arabic, each light then dark. No screen calls an
action that needs a fresh sign-in yet, so the test makes changing the company ask for one.
