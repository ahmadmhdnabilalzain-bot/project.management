# Web design: the site side of R1

**Status:** design for review. **Covers:** M06-8b (daily report on the phone) and M07-6b (inspection and NCR screens). **Rules it follows:** `docs/design/03-meetings-and-daily-logs.md`, `docs/design/04-quality.md`, `docs/design/RULINGS.md` section 14. It uses the visual language, date rule and components of `docs/design/document-control-web.md`. **Mock-ups:** `docs/design/mockups/site/`. Where this page and a module design differ, the module design wins.

## 1. Principles

- The phone is the first screen: one column, 44 px targets, numbers with the numeric keypad.
- One decision per screen, in a bar fixed to the bottom of a phone and at the end side on a desktop.
- A screen says what it cannot do and why, beside the control (no signal, hold point).
- No amount appears on any site screen.

## 2. Screens

### 2.1 Daily report

Order follows the day on site: site status, weather, labour, work done with photos, equipment, hindrances, visitors. Labour is one number per company and trade, with a subtotal per company and a total; companies sit side by side on a desktop so a number stays next to its trade. *Copy yesterday* fills the numbers, marks each one *from yesterday* until it is edited or confirmed (one by one or *Confirm all*), and *Submit* stays disabled, saying how many are left. Equipment lines can be edited, added and removed. Text actions are in the accent colour with an icon and a 44 px target. Weather arrives from the weather service; changing it asks for a reason. Each photo shows where and when it was taken. Earlier reports and their state sit beside the form on a desktop, and a day the site was closed is named.

**Without a signal** (design 03 section 3.2.5): a notice says changes are kept on the phone and can be lost if browser data is cleared, a list shows what is waiting to upload, and *Submit* is disabled with the reason as its label. A line that changed on the server meanwhile opens the conflict screen; nothing is overwritten silently. A report locked meanwhile offers the unsent edits as an amendment.

**Client and consultant** read the same report with totals on top and labour as counts by company and trade. They see no worker names, documents or permits (RULINGS section 14). Visitor names are not listed here; design 03 decides who may open them. Photos are the evidence, so they are large here and each opens in a dialog with its work item, place, company, date, previous, next and close.

### 2.2 Inspection request

One page with a step line (Request, Booked, Result) and a **hold point** banner that stays on screen until the consultant releases it. The request shows the drawing revision, the inspection plan, the slot and the notice it gives against the notice required. Nothing is answered or chosen in advance: the screen counts the answers and the button says what is missing. Checklist answers are Yes, No or N/A, and N/A asks for a reason. Concrete and waterproofing need a photo taken on site.

The consultant sees the contractor's answer under each of their own, then records *Approved*, *Approved with comments* or *Rejected*; the last two require a comment, and a rejection says that the hold point stays. Approving a hold point is signed (design 04). The person who asked for the inspection cannot record its result. **Inspections need a connection in R1** (design 04 section 1): there is no offline queue on this screen.

### 2.3 Non-conformance report

The step line shows Issued, Acknowledged, Cause and action, Accepted, Fixed and re-inspected, with organisation and date. The responsible party writes the cause category, root cause, corrective action, preventive action and finish date, and sends them. The consultant reads them beside the finding and first chooses *Accept* or *Send back*; only *Send back* shows the reason field, which is required. *Back-charge* shows only its state (not decided, none, recorded), never an amount.

## 3. States

| State | What the screen does |
| --- | --- |
| Loading | Skeleton of the same layout |
| Empty | One sentence and the one action that fills the list |
| Offline | Daily report as above; other screens say they need a connection and keep typed text |
| Stale version | Shows both values and asks which to keep |
| Refused | The server's reason in plain words beside the control |

## 4. Arabic and accessibility

Layout mirrors; codes, dates and numbers keep their own direction. Radios are real radios, the step line is an ordered list with the current step marked, and status is words as well as colour. Terms proposed, for a native reader: التقرير اليومي (daily report), طلب فحص (inspection request), نقطة إيقاف (hold point), تقرير عدم مطابقة (NCR), الإجراء التصحيحي (corrective action), الإجراء الوقائي (preventive action), الخصم على الجهة المسؤولة (back-charge).

## 5. Open points

| # | Question | Recommendation, used in the mock-ups |
| --- | --- | --- |
| S-1 | May the client read a report before it is countersigned? | Yes, once submitted, with the state shown |
| S-2 | Does the client see subcontractor company names beside the counts? | Yes: RULINGS section 14 says counts by trade and company |
| S-3 | Is *Copy from yesterday* wanted? It saves time and can carry a wrong number forward | Keep it, and mark copied numbers until someone edits or confirms them (M06-8b) |
| S-4 | The site works Saturdays, but the tenant calendar's default weekend is Saturday and Sunday | Reports exist for every day worked; deadlines in working days follow the tenant calendar, which each client sets |

## 6. Not designed here

Inspection and NCR registers, the snag screens, the client's and contractor's landing widgets, and the screen for resolving an offline conflict.
