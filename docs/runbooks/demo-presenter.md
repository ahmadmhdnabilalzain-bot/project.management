# Presenting the demo

**Unfinished: notes for whoever writes the script.** No page has been walked yet.

## Where the facts are

- The ten real steps, who signs in and what to do when something hangs:
  `docs/deployment/demo-showing.md` on `claude/p4-demo-data` (not `docs/runbooks/`).
- Menu names of the example pages: `title.en` in
  `apps/web/src/features/showcase/*/area.ts`; page words in each `locales/en.json`.
  Areas in menu order: Project stages, Specified and submitted, People, Authority
  approvals, Quality and safety, Materials, Site, Communication, Chat, Money.
- Facts that pages must agree with: `docs/design/demo-tower-facts.md`.

## Running it to walk the steps

This branch has no `scripts/story`. Merge `claude/p4-demo-host-final` into it in a scratch
worktree; three files conflict (`.prettierignore`: keep both sides;
`apps/web/src/shell/nav-list.tsx`: keep this branch's; the demo realm JSON: take the demo
branch's `loginTheme`). Whoever builds the real demo meets the same three conflicts.

Then `python3 scripts/story/run.py demo-up`, open
`https://127.0.0.1:10443/?key=<DEMO_ACCESS_KEY of .story/env>`, and load the records with
`DEMO_ACCESS_KEY=... python3 scripts/demo/data.py` (about five minutes; it ran clean on
23 December, 110 of 110).
