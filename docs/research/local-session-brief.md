# Brief for the owner's local Claude session

This is the prompt the owner pastes into their local Claude session (L-027).
That session has a real browser and admin rights on the repository, and it
reaches pages the cloud sessions cannot. Paste everything below the line.

---

## Task: verify blocked official pages, research attendance APIs, clean merged branches

**Rule 1: you drive everything yourself (L-028).** Run the browser through your browser-automation tool and the terminal through `gh` and `git`, end to end. Never ask the owner to open a page, click, copy or paste. The only allowed owner touchpoint is a GitHub password or 2FA re-confirmation. If a page shows a CAPTCHA, a login wall or a UAE PASS prompt, skip that item and report it as blocked. Never hand it to the owner.

You are a worker for the leading cloud session of the repository `ahmadmhdnabilalzain-bot/project.management`. Clone it or pull `main`, then read `CLAUDE.md` ("If you are a worker session"), `docs/ENGINEERING_STANDARDS.md` and the entries L-055, L-059 and L-060 of `docs/LEDGER.md` (L-059 replaces the shared server of L-055). The repository is public: never commit secrets, tokens, credentials or personal data, including any email address.

### Owner decisions that shape this research (L-055, L-059, L-060)

- **Every client has its own installation (L-059, L-060).** Two clients never share a server, a database or file storage. We host it, or the client does. So the hosting checks compare UAE hosts for one small installation that is set up again for each client, with the price of one installation. The government checks must say clearly whether a government entity may run its own installation on a commercial cloud host in the UAE, or needs a certified or government host, and which certification.
- **AI location does not matter to the owner.** The government checks must still say whether any rule stops a government entity's documents from reaching a model hosted outside the UAE.
- **Attendance integrations come later, through the API of whatever system each site installs.** Research those APIs now so the later adapters are quick (Part B).
- **Escrow, chat and subcontractor money.** These are settled. Escrow is out of scope. Nothing to research.

### Part A: verify official pages that cloud sessions cannot reach

**Parts A and B are done** (2026-12-23, a cloud session): [local-verification-2026-12.md](local-verification-2026-12.md). Part C is still open.

Work through both checklists:

1. `docs/security/government-compliance.md` §6 "For the owner's local session to verify": items 1 to 15, rows GOV-01 to GOV-24.
2. `docs/research/hosting-provider-matrix.md` §7 "For the owner's local session to verify": items 1 to 10.

For each item:

- Open the official page in the browser. Follow the official PDF or download link where the checklist names one, and read the document itself, not a news summary.
- Record the exact URL you read, the date accessed, the document title and version, and short verbatim quotes (at most a few sentences each) that answer the "Fact to confirm" column.
- Give a status:
  - `confirmed`: the doc on main is right;
  - `changed`: the doc on main is wrong or out of date; say what is true now;
  - `not found`: the page exists but does not answer the question;
  - `blocked`: CAPTCHA, login, UAE PASS, or a request form that needs the owner's identity. Do not submit any form that asks for the owner's name, email or phone.
- Use official sources only: government, regulator or vendor domains. A third-party page may point you to the official one but is never the evidence.
- Do not invent or infer a fact you did not read. "Not stated" is a valid answer.

### Part B: attendance systems used on UAE construction sites

Goal: for each system a UAE site is likely to install, know whether and how our vendor-neutral ingest API (`docs/design/06-site-attendance.md`) can receive its events.

1. Start with the major time-attendance and access-control vendors sold in the UAE, for example ZKTeco, Suprema (BioStar 2), HID, Hikvision, IDEMIA and Anviz. Add any construction-workforce or turnstile systems you find with a UAE distributor or reference site. Drop a vendor if you find no UAE presence.
2. For each system, read the vendor's own developer documentation and record:
   - whether it has an API: REST, webhook or event push, SDK, database or file export;
   - whether the docs are public or need a partner or NDA agreement;
   - how a client authenticates;
   - the fields an attendance event carries: device id, person id, timestamp with time zone, direction (in or out), verification method;
   - whether biometric matching happens on the device, so that templates never leave it;
   - whether there is a cloud version, and where it hosts data.
3. Score each system's fit with our ingest contract: `push fits`, `needs a gateway`, `export only`, or `unknown`.

### Part C: delete merged branches (the cloud proxy refuses branch deletion)

1. List remote branches: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/branches?per_page=100" --jq '.[].name'`.
2. For each branch other than `main`, find its pull requests: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=all&head=ahmadmhdnabilalzain-bot:<branch>"`.
3. Delete the branch only when it has **no open PR** and its latest PR is **merged**:

   ```bash
   gh api -X DELETE "repos/ahmadmhdnabilalzain-bot/project.management/git/refs/heads/<branch>"
   ```

4. Keep every branch with an open PR, every branch with no PR at all, and `main`. Workers are still pushing to those.

Then dismiss these CodeQL alerts as false positives. Cloud sessions get HTTP 403 on code-scanning calls. Find each alert by its file under the repository's Security tab, or with `gh api "repos/ahmadmhdnabilalzain-bot/project.management/code-scanning/alerts?state=open"`, then run `gh api -X PATCH .../code-scanning/alerts/<n> -f state=dismissed -f dismissed_reason="false positive" -f dismissed_comment="<reason>"`:

- `packages/signature-core/src/hash.ts`, two alerts, "password hashed insecurely" (PR #148). Reason: the tainted value is the authentication-assurance label `pm-password` (ADR-0011 D5), which is hashed as signature evidence. No password is handled.
- `apps/api/src/modules/attendance-devices/strict-json.ts`, "remote property injection" (PR #132). Reason: the parser builds objects with `Object.fromEntries`, so no prototype is written through a user key. Dismiss it only if the code still uses `Object.fromEntries`. If not, report it and leave it open.

Report each alert number you dismissed.

Then clear the leftover scan configurations that make every CodeQL check end as "neutral". In the repository's **Security** tab open **Code scanning**, then **Tool status**. For the branch `main`, delete only these:

- CodeQL, category `/language:javascript-typescript` (it comes from the first version of `codeql.yml`);
- Trivy configurations for the dev-stack images that were uploaded by `ci.yml`. Keep the ones from `images-dev-stack.yml`.

If a configuration shows a scan newer than 2026-12-22 01:15 UTC, leave it and report it.

Also confirm, without changing anything, that the `main-protection` ruleset requires these eight checks: `markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test` and `build`.

### Release tags (needs the owner's admin right)

Release tags must never move or be deleted: every client copy trusts them. In the repository's
**Settings**, open **Rules**, then **Rulesets**, then **New ruleset**, **New tag ruleset**:

1. Name `release-tags`, enforcement **Active**, no bypass list.
2. Target tags: **Include by pattern** `v*`.
3. Tick **Restrict updates** and **Restrict deletions**. Leave the other rules off.
4. Create. Report what the page shows.

### Part D: deliver

1. Write everything to a new file, `docs/research/local-verification-2026-12.md`, with one section per part:
   - **Part A:** two tables, one per checklist, with the columns `#`, Item, URL read, Accessed, Document and version, Verbatim evidence, Status, What changes in our doc.
   - **Part B:** one table per vendor with the fields in step 2 and the fit score.
   - **End of file:** a "Blocked items" list saying exactly what stopped each one.
2. Do not edit any other file. The leader folds your findings into the designs, the ledger, the handover, the roadmap and the ADRs.
3. Branch `claude/local-gov-verification` from `main`. Use one Conventional Commit: `docs: verify blocked sources and attendance APIs`.
4. Run `make check` before pushing. If `make` is unavailable, run `python3 scripts/check_governance.py` and `npx markdownlint-cli2 docs/research/local-verification-2026-12.md`.
5. Open a **draft** PR filled in from `.github/pull_request_template.md`. In the description include:
   - counts of confirmed, changed, not found and blocked items;
   - the three most important `changed` findings;
   - the hosting and AI-location answer for government clients;
   - the attendance fit scores;
   - the deleted branches;
   - the CodeQL alerts dismissed;
   - what the ruleset shows.
6. When CI is green, mark the PR ready for review, then stop. Do not merge. The leading session reviews and merges it.

### Done when

- Every Part A item has a row with a status, and every `confirmed` or `changed` row has a URL and verbatim evidence.
- Every Part B vendor has a fit score backed by a vendor URL.
- Only merged branches with no open PR were deleted.
- The PR is green and ready for review.
