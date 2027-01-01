# Submittal screens: pictures

Taken by `apps/web/e2e/submittals.spec.ts` with `SCREENSHOT_DIR` set, over a fake API. All data is synthetic.

| Screen | Pictures |
| --- | --- |
| Register, what waits for us | `submittals-en-light-desktop.png`, `submittals-en-dark-desktop.png`, `submittals-en-light-phone.png`, `submittals-ar-light-phone.png` |
| Register, all | `submittals-all-en-light-desktop.png` |
| One submittal under review | `submittal-review-en-light-desktop.png`, `submittal-review-en-light-phone.png`, `submittal-review-ar-light-desktop.png`, `submittal-review-ar-dark-desktop.png` |
| A draft that waits for a file's copy | `submittal-waits-en-light-desktop.png`, `submittal-waits-ar-light-phone.png` |

## Signing a decision

Taken by `apps/web/e2e/submittal-signing.spec.ts` with `SCREENSHOT_DIR` set.

| Screen | Pictures |
| --- | --- |
| What is signed, and the mark | `signing-en-light-desktop.png`, `signing-drawn-en-light-desktop.png`, `signing-ar-light-desktop.png`, `signing-ar-dark-phone.png` |
| The record afterwards, with its signature | `signed-en-light-desktop.png`, `signed-ar-light-desktop.png` |

## The review stamp

Real renders of the stamp template on the demo sheet `ARC-SD-501-A` (A1): the whole sheet with its
stamp, then the stamp for each of the four codes. The code A picture is of an unsigned decision, the
others of a signed one.

| What | Picture |
| --- | --- |
| English | `review-stamp-en.png` |
| Arabic | `review-stamp-ar.png` |
| Approved (code A): the stamped sheet and the review sheet, English and Arabic | `review-answer-approved.png`, `review-answer-approved-ar.png` |
| Returned (code C): the same, with the date to send it again | `review-answer-returned.png`, `review-answer-returned-ar.png` |

## The two dates

Taken by `apps/web/e2e/submittals.spec.ts` with `SCREENSHOT_DIR` set.

| Screen | Pictures |
| --- | --- |
| Register: the date a review is due, and the date to send again | `dates-register-en.png`, `dates-register-ar.png` |
| The record under review | `dates-record-review-en.png`, `dates-record-review-ar.png` |
| The record sent back | `dates-record-again-en.png`, `dates-record-again-ar.png` |
