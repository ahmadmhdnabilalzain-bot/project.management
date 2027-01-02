# Walking the assistant without a model

The story stack has no model, so the assistant says it has none and no conversation can be walked.
This override answers the provider's address from a script inside the API process. No real model
is asked, no key is needed, and every record in the story stack is invented.

## Run

From the repository root:

```bash
STORY_COMPOSE_EXTRA=$PWD/infra/story/assistant/compose.yaml python3 scripts/story/run.py up
```

Then, as the host administrator, switch the assistant on for the installation (accept the
statement and set a monthly budget) and for the project. Until then no launcher shows.

Ask with one of these words in the question; anything else is answered "not available to me yet":

| Word in the question | Tool it calls |
| --- | --- |
| RFI, استفسار | `list_rfis` |
| blocker, عوائق | `list_blockers` |
| submittal, اعتماد | `list_submittals` |
| inspection, فحص | `list_inspections` |
| progress, تقدم | `progress_overview` |

A tool the asker may not use is not offered, so the same question can be answered for one person
and not for another. `WALK_SECTOR=government` walks the refusal for a government client.

## What would have left the installation

Every request to the model is printed as one line that starts `ASSISTANT-STAND-IN`. Read it for
names, emails, phone numbers and amounts: none of them should be there.

```bash
docker compose --env-file .story/env -f infra/story/compose.yaml logs api | grep ASSISTANT-STAND-IN
```

## What this does not show

How a real model behaves: which tool it picks, what it writes, and how it handles a hostile
record. Those belong to the evaluation with a real model, which waits for the security review of
the removal of personal data.
