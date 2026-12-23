# Showing the demo

One page for the person who presents. Setting it up is in
[demo-render-neon.md](demo-render-neon.md); every name and company is invented.

## Before and after

The evening before and after the meeting, someone with the keys follows
[before and after a meeting](demo-render-neon.md#before-and-after-a-meeting): `demo.py on`,
`demo.py reset` for a fresh story dated that day, and `demo.py off` afterwards. Between meetings
the demo is paused and costs under 1 USD a month.

## Who signs in

Open each in its own browser profile (or private window of a different browser), before the
client arrives. Passwords are in your password manager.

| Sign in as | Person | Plays |
| --- | --- | --- |
| `demo.consultant@example.com` | Mariam Saleh | the consultant who reviews and signs |
| `demo.contractor@example.com` | Sara Nasser | the contractor's document controller |
| `demo.manager@example.com` | Omar Haddad | the contractor's checker |

On the first page, pick **Larkspur Heights Tower** at the top; the menu appears then. Arabic is
in the menu under the person's name.

## Before the story

Show the lists: **Drawings** (eight, open `DWG-LH-0001` for a full A1 sheet) and
**Submittals** (in every state, from draft to approved and returned).

## The story, ten steps

The record is **Level 5 toilet core, shop drawing**.

1. **Mariam:** Submittals, open the record. The drawing is on screen.
2. **Mariam:** choose **C · Revise and resubmit** and type why.
3. **Mariam:** **Review and sign**, type `Mariam Saleh`, **Sign and record**.
4. **Sara:** open the record (tab **All**). Read the comment and the signature.
5. **Sara:** **Start new revision**, confirm.
6. **Sara:** file is **Drawing**: choose `ARC-SD-501-B.pdf`, **Upload**, wait for
   "Passed the safety check".
7. **Sara:** **Submit**, confirm.
8. **Omar:** open the record, **A · Approved**, **Record decision**, confirm.
9. **Mariam:** open the record, **A · Approved**, **Review and sign**, **Sign and record**.
10. **Sara:** reload. Approved, with both signatures marked **Valid**.

Have `ARC-SD-501-B.pdf` on the desktop. It is in the repository at
`apps/api/demo-files/drawings/`.

**"Confirm it's you"** may appear at step 3 or 9. That is intended: a signature needs a sign-in
of the last five minutes. Press **Continue to sign-in**, type the password, then **Review and
sign** again; nothing you typed is lost.

## When something hangs

| What you see | Do |
| --- | --- |
| A file stays "being prepared", or Submit is refused for a moment | Wait half a minute, press Submit again. If it stays, the worker is off: `python3 scripts/demo/demo.py on` |
| A page does not load | Reload. Then `python3 scripts/demo/demo.py check` |
| You are sent to sign in again | A session ends after 30 minutes without a click: sign in, the record is where you left it |
| Sign-in does not load | The sign-in server takes some minutes after being switched on |
| You clicked the wrong answer | Carry on, or `python3 scripts/demo/demo.py reset` and sign in again (some minutes) |
| The internet is bad | Use the laptop, below |

## The laptop, if the connection is bad

Before the meeting, on a laptop with Docker (Linux, or Docker Desktop with host networking):

```bash
python3 scripts/story/run.py up --demo    # some minutes the first time
python3 scripts/demo/data.py              # about two minutes
```

It is at `https://127.0.0.1:10443` with the same people and the same data. The password of all
of them is `STORY_USER_PASSWORD` in `.story/env`. To start over, run both commands again.

## What the client will not see yet

- No stamp on the returned drawing and no printed review sheet.
- No progress or money figures, and "My work" on the first page is empty.
- Nothing shows as late: the data is made on the day, and the product dates it then.
- Three shop drawings in the register say "Not published": a shop drawing is published only
  after its approval.
