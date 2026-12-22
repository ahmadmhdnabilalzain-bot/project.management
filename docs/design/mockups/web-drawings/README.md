# Drawing register and drawing page: screenshots of the built screens

Taken by `apps/web/e2e/drawings.spec.ts` over a fake API with synthetic data (M02-11b, design
`docs/design/document-control-web.md`). Retake them with:

```sh
SCREENSHOT_DIR=<folder> pnpm --filter @pm/web exec playwright test drawings --trace off
```

- `register-<language>-<theme>-<width>.png`: the register.
- `drawing-<language>-<theme>-<width>.png`: a drawing on its current revision, with its sheet.
- `superseded-<language>-<theme>-<width>.png`: a superseded revision.
- `closed-en-light-desktop.png`: a drawing whose current revision is not open to the company.

The superseded sheet is the marked copy a server gives for such a revision; the watermark in the
picture is part of the test file.
