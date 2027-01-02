# The client folder

This folder is where one client's copy of the product is made to look and read the way they want.
In the main product it holds only this page, and the product looks as usual.

Everything here is optional. Add only what the client wants changed.
A complete example of every file is in `packages/client-config/example/`: copy from there.

| What you want to change    | File                                        | What to write                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The client's name          | `settings.json`                             | `client`: a short name with no spaces (used in technical records) and the name people see, in English and Arabic                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| The product's name         | `settings.json`                             | `product`: the name, and the words after it in English and Arabic                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Hide a part of the product | `modules.json`                              | `disabled`: the list of parts to switch off. Its records are kept. The parts that can be off are `assistant`, `attendance`, `authority-approvals`, `blockers`, `boq`, `certificates`, `chat`, `commercial-terms`, `document-control`, `forms`, `handover`, `org-chart`, `payment-claims`, `progress`, `quality`, `regulations`, `site`, `staff-documents`, `subcontracts`, `tendering` and `variations`; `org-chart` needs `staff-documents`; `quality` needs `document-control` and `forms`; `tendering` needs `document-control` and `contracts`; `payment-claims` needs `contracts` and `variations` needs `contracts`, which is always on; `commercial-terms` needs `contracts` and `subcontracts` needs `contracts`; `certificates` needs `contracts`, `boq`, `commercial-terms` and `payment-claims` |
| Change wording on screens  | `labels/en/...json` and `labels/ar/...json` | only the texts you change, in **both** languages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Colours                    | `theme.json`                                | the colour's name and its new value, such as `#0b6b57`, for the light look and the dark look                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Logo                       | `logo/logo-light` and `logo/logo-dark`      | two pictures (PNG or SVG, at most 200 KB each): one for light pages, one for dark pages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## What must never go in this folder

No passwords, keys or personal data. Passwords and keys belong in the secure settings of the
place where the product runs (its environment variables or secret store). People's names, emails
and phone numbers belong in the product itself, where access to them is controlled.

## Rules that protect the product

- A wording change keeps the parts in double braces, such as `{{count}}`, exactly as they are.
- A wording change is plain text. No web code.
- If a text changes with a number (one item, many items), give every version of it.
- Colours must stay readable. A combination that is too faint is refused, and the message says
  which two colours and how faint they are.
- Save every file as UTF-8 (the usual choice), and put real files here, not shortcuts.
- A logo saved as SVG must be a "plain" or "optimised" SVG: only a drawing, nothing that
  links elsewhere or runs. PNG always works.
- A status colour (good, needs attention, critical, information) must stay in its own colour
  family: red cannot become green.
- A file or a name the product does not know is refused, so a spelling mistake is never ignored.

## How to check your changes

Ask your developer (or Claude) to run:

```sh
pnpm --filter "@pm/web..." build
```

If something is wrong, the message names the file, the line of the setting and the reason.

## When changes take effect

The product reads this folder **once, when it is built and when it starts**.
After a change, it has to be built and started again. Nothing changes while it is running.
