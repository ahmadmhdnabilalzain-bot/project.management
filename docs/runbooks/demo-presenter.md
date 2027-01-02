# Showing MubinFlow - Projects to a client

Read this once from top to bottom, then keep it open on a second screen or on paper. It has three paths:

- **Path A** (15 minutes): your client is a developer.
- **Path B** (15 minutes): your client is a consultant.
- **Path C** (5 minutes): he has no time.

Everything on screen is invented: the tower, the companies and the people.

Two kinds of page are in the demo. **Real pages** save what you do (Home, Drawings, Submittals, Payment claims). Pages marked **Preview** are examples of what we are building: show them, say so, and do not type in them.

A mark such as **[Preview page]** after a step tells you which kind you are on. **Still being corrected** means the page may have changed since this was written (23 December): click through it once before the client arrives.

## Before the client arrives

1. Open the demo link with its key, on your laptop, in Chrome. You see **Who would you like to be?** Nobody types a password.
2. If the demo was paused, switch it on first (`demo.py on`, see `docs/deployment/demo-showing.md`).
3. Choose your client's side: **Nadia Voss** (developer) or **Anouk Farouk** (consultant).
4. You should be on the tower's home, with the full menu. If the top says **No project selected**, choose **Larkspur Heights Tower** there.
5. As Anouk Farouk (the developer does not see this register), open **Submittals**, **All**, search `toilet`, and check that **Level 5 toilet core, shop drawing** says **In review**. If it says **C · Returned**, somebody has used it: run `demo.py reset` or ask us to (see `docs/deployment/demo-showing.md`).
6. Then switch to your client's side. Move around with the menu, not with the browser's reload button.

To change person during the showing, press **Switch person** at the top and choose the card. You land on that person's home of the tower.

**Do not click Home in the menu.** It takes you out of the project: the menu shrinks to one line. If that happens, choose **Larkspur Heights Tower** at the top.

The numbers on the screens move with the day and with every answer you record. Read them from the screen, not from this page.

## The opening line

"On a site, people spend their days calling each other to ask what was sent, who has it and what is late. With this, nobody has to call anybody."

## Path A: your client is a developer (15 minutes)

### 1. Start with the pain (1 min)

- **Signed in as:** Developer (Nadia Voss)
- **Menu:** none, you are already on the project home
- **Click:** Nothing yet. Point at the tiles.
- **Say:** "On a building project you spend the day calling people to ask where things are. Here nobody has to call anybody. This is your tower on one page."
- **They see:** "Larkspur Heights Tower", "Stage: Construction", "Role on this project: Developer", and tiles such as "Waiting for your decision", "Authority inspections", "Payment claims open", "Open actions from meetings", "Workers on site today".

### 2. Specified against submitted: the fire alarm (3 min) [Preview page]

- **Signed in as:** Developer (Nadia Voss)
- **Menu:** Specified vs submitted > Systems
- **Click:** In the list, "Fire alarm and voice evacuation panels". Scroll down to "Course of the review".
- **Say:** "This is the fire alarm. On the left, what the design asked for. Beside it, what was offered, clause by clause. The first round came back, and you can see what was fixed. This page is an example of what we are building."
- **They see:** "Met 19 of 20 clauses", "To be judged 1", clauses marked "Resolved" or "Changed", the maker "On the list", and the dates of each round with its code.

### 3. A drawing in review (2 min)

- **Signed in as:** Consultant (Anouk Farouk): first press **Switch person**
- **Menu:** Submittals
- **Click:** "Level 5 toilet core, shop drawing" (use the search box if you do not see it). Press **+** and show the accessible toilet door, which swings inwards.
- **Say:** "This drawing came from the contractor and it waits for the consultant. It is on the screen: no email, no printing to read it."
- **They see:** The drawing, the four stages across the top with "You are here", and "Your decision" with A, B, C and D. **Marks on the drawing are not in this version yet: do not show or promise them.**

### 4. Decide and sign (2 min)

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** you are still on the drawing
- **Click:** "C · Revise and resubmit". Type in "Reason": `The accessible toilet door swings into the turning space. Change it to a sliding door.` Then "Review and sign", type `Anouk Farouk` in "Your name", then "Sign and record".
- **Say:** "The consultant answers, and signs. The answer, the name, the time and the exact file are kept together. Nobody can say later that it was never answered."
- **They see:** "C · Returned", "Comments from the review", and under "Signatures" the name Anouk Farouk marked "Valid". If it asks "Confirm it's you", press "Continue as Anouk Farouk". **The stamp on the drawing is not in this version yet.**

### 5. The weekly meeting and its task (2 min) [Preview page, still being corrected]

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Communication > Weekly meeting minutes, then Communication > Actions register
- **Click:** On the minutes list point at "Weekly progress meeting no. 14". Then in the register open "ACT-LH-203" (type 203 in "Search").
- **Say:** "This was said in a weekly meeting. It became a task for one person at once. On Tuesday the consultant checked it, it was not done, and it says so. Nobody argues about who said what. This page is an example."
- **They see:** "Report the facade embed survey for L3 to L6", "Checked, not done", and the history: said in the meeting, became a task for Dina Karlsson, checked on Tuesday 15 Dec 2026: "The survey of L5 and L6 is still missing."

### 6. Government inspections (1 min) [Preview page]

- **Signed in as:** Developer (Nadia Voss): first press **Switch person**
- **Menu:** Authority approvals > Inspections
- **Click:** Nothing. Show the month.
- **Say:** "Government inspections are on a calendar: what passed, what failed, what is coming. This page is an example."
- **They see:** December 2026 with entries marked "Failed", "Passed" and "Planned".

### 7. Money: the developer's budget (1 min) [Preview page, still being corrected]

- **Signed in as:** Developer (Nadia Voss)
- **Menu:** Money > Budget and payment plan
- **Click:** Nothing. Show the top, then scroll to "Your payment plan".
- **Say:** "This is your money: budget, what is committed, what waits for your decision. This page is an example."
- **They see:** "Project budget, AED 143,450,000", "Committed, AED 131,580,000", "Waiting for you", and the payment plan chart.

### 8. Money: what you do not see (1 min)

- **Signed in as:** Developer (Nadia Voss)
- **Menu:** Payment claims
- **Click:** "CTR-LH-0001 · claim 11".
- **Say:** "You see each payment claim, where it is and how late it is. You do not see the amount the contractor typed in his claim. Each party sees only its share."
- **They see:** The register with each claim's stage, who it waits for and how late it is, and on the claim its history. No amount anywhere. Do not press the buttons on the claim.

### 9. Client decisions (1 min) [Preview page, still being corrected]

- **Signed in as:** Developer (Nadia Voss)
- **Menu:** Communication > Client decisions
- **Click:** Nothing. Point at the one marked "Overdue".
- **Say:** "What waits for your choice is listed with its date, so the site is never stopped because nobody asked you."
- **They see:** "Choose the finish of the apartment door hardware", "Overdue".

### 10. Arabic (1 min)

- **Signed in as:** Developer (Nadia Voss)
- **Menu:** any page of the project
- **Click:** "العربية" at the top of the page, beside "English". To go back, "English".
- **Say:** "And the same system in Arabic."
- **They see:** The menu and the page turn to right to left. Names of companies and some example texts stay in English.

## Path B: your client is a consultant (15 minutes)

### 1. Start with the pain (1 min)

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** none, you are already on the project home
- **Click:** Nothing yet. Point at the tiles.
- **Say:** "You spend the day answering calls about what you have reviewed and what is late. Here nobody has to call anybody. This is everything that waits for you."
- **They see:** "Larkspur Heights Tower", "Role on this project: Lead consultant", a line such as "13 submittals wait for you" with the button "See what waits", and tiles such as "Waiting for your review", "Offers that deviate", "Inspections asked for", "Actions to check today", "Open RFIs".

### 2. Specified against submitted: the fire alarm (2.5 min) [Preview page]

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Specified vs submitted > Systems
- **Click:** In the list, "Fire alarm and voice evacuation panels". Scroll down to "Course of the review".
- **Say:** "This is the fire alarm. On the left, what the design asked for. Beside it, what was offered, clause by clause. The first round came back, and you can see what was fixed. This page is an example of what we are building."
- **They see:** "Met 19 of 20 clauses", "To be judged 1", clauses marked "Resolved" or "Changed", the maker "On the list", and the dates of each round with its code.

### 3. A drawing in review (2 min)

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Submittals
- **Click:** "Level 5 toilet core, shop drawing" (use the search box if you do not see it). Press **+** and show the accessible toilet door, which swings inwards.
- **Say:** "This drawing came from the contractor and it waits for the consultant. It is on the screen: no email, no printing to read it."
- **They see:** The drawing, the four stages across the top with "You are here", and "Your decision" with A, B, C and D. **Marks on the drawing are not in this version yet: do not show or promise them.**

### 4. Decide and sign (1.5 min)

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** you are still on the drawing
- **Click:** "C · Revise and resubmit". Type in "Reason": `The accessible toilet door swings into the turning space. Change it to a sliding door.` Then "Review and sign", type `Anouk Farouk` in "Your name", then "Sign and record".
- **Say:** "The consultant answers, and signs. The answer, the name, the time and the exact file are kept together. Nobody can say later that it was never answered."
- **They see:** "C · Returned", "Comments from the review", and under "Signatures" the name Anouk Farouk marked "Valid". If it asks "Confirm it's you", press "Continue as Anouk Farouk". **The stamp on the drawing is not in this version yet.**

### 5. The weekly meeting and its task (2 min) [Preview page, still being corrected]

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Communication > Weekly meeting minutes, then Communication > Actions register
- **Click:** On the minutes list point at "Weekly progress meeting no. 14". Then in the register open "ACT-LH-203" (type 203 in "Search").
- **Say:** "This was said in a weekly meeting. It became a task for one person at once. On Tuesday the consultant checked it, it was not done, and it says so. Nobody argues about who said what. This page is an example."
- **They see:** "Report the facade embed survey for L3 to L6", "Checked, not done", and the history: said in the meeting, became a task for Dina Karlsson, checked on Tuesday 15 Dec 2026: "The survey of L5 and L6 is still missing."

### 6. Government inspections (1 min) [Preview page]

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Authority approvals > Inspections
- **Click:** Nothing. Show the month.
- **Say:** "Government inspections are on a calendar: what passed, what failed, what is coming. This page is an example."
- **They see:** December 2026 with entries marked "Failed", "Passed" and "Planned".

### 7. Permits to work (1 min) [Preview page]

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Quality and safety > Permits to work
- **Click:** Nothing. Show the list.
- **Say:** "Dangerous work needs a permit, and you see which are in force right now."
- **They see:** "In force or asked for today", with type, place, company and "Time left". After 5 pm in the UAE they read "Ended 17:00": then say "these were today's".

### 8. Workers and their documents (1 min) [Preview page, still being corrected]

- **Signed in as:** Contractor (Dina Karlsson): first press **Switch person**
- **Menu:** People > Workforce
- **Click:** Nothing. Show the counts.
- **Say:** "This is the contractor's view of the people on site and the state of their papers. Other parties see numbers, not names."
- **They see:** "On the project", "Present today", "Expired papers", and one line for each company.

### 9. One person's documents (1 min) [Preview page, still being corrected]

- **Signed in as:** Contractor (Dina Karlsson)
- **Menu:** People > Our staff
- **Click:** "Uma Ximenes" (first in the list).
- **Say:** "Every person has their documents and their attendance. An Emirates ID that has run out is flagged here before it stops someone at the gate."
- **They see:** A specimen Emirates ID marked "Expired", passport, residence visa, labour card with their dates, and "Attendance, last 30 working days".

### 10. Money: what you do not see (0.5 min)

- **Signed in as:** Consultant (Anouk Farouk): first press **Switch person**
- **Menu:** Payment claims
- **Click:** "CTR-LH-0001 · claim 11".
- **Say:** "You see each payment claim, where it is and how late it is. You do not see the amount the contractor typed in his claim. Each party sees only its share."
- **They see:** The register with each claim's stage, who it waits for and how late it is, and on the claim its history. No amount anywhere. Do not press the buttons on the claim.

### 11. Money: what the contractor sees (0.5 min)

- **Signed in as:** Contractor's quantity surveyor (Faris Delacroix): first press **Switch person**
- **Menu:** Payment claims
- **Click:** "CTR-LH-0001 · claim 11". Do not press the buttons.
- **Say:** "The same claim for the contractor. Here the amount is, because it is his."
- **They see:** "Claimed amount", "AED 4,730,000.00" and "Only your company can see this amount." Dina Karlsson, who controls documents, does not have this page.

### 12. Arabic (1 min)

- **Signed in as:** Consultant (Anouk Farouk): first press **Switch person**
- **Menu:** any page of the project
- **Click:** "العربية" at the top of the page, beside "English". To go back, "English".
- **Say:** "And the same system in Arabic."
- **They see:** The menu and the page turn to right to left. Names of companies and some example texts stay in English.

## Path C: you have 5 minutes

### 1. Start with the pain (0.5 min)

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** none, you are already on the project home
- **Click:** Nothing yet. Point at the tiles.
- **Say:** "You spend the day answering calls about what you have reviewed and what is late. Here nobody has to call anybody. This is everything that waits for you."
- **They see:** "Larkspur Heights Tower", "Role on this project: Lead consultant", a line such as "13 submittals wait for you" with the button "See what waits", and tiles such as "Waiting for your review", "Offers that deviate", "Inspections asked for", "Actions to check today", "Open RFIs".

### 2. Specified against submitted: the fire alarm (1 min) [Preview page]

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Specified vs submitted > Systems
- **Click:** In the list, "Fire alarm and voice evacuation panels". Scroll down to "Course of the review".
- **Say:** "This is the fire alarm. On the left, what the design asked for. Beside it, what was offered, clause by clause. The first round came back, and you can see what was fixed. This page is an example of what we are building."
- **They see:** "Met 19 of 20 clauses", "To be judged 1", clauses marked "Resolved" or "Changed", the maker "On the list", and the dates of each round with its code.

### 3. A drawing in review (0.5 min)

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Submittals
- **Click:** "Level 5 toilet core, shop drawing" (use the search box if you do not see it). Press **+** and show the accessible toilet door, which swings inwards.
- **Say:** "This drawing came from the contractor and it waits for the consultant. It is on the screen: no email, no printing to read it."
- **They see:** The drawing, the four stages across the top with "You are here", and "Your decision" with A, B, C and D. **Marks on the drawing are not in this version yet: do not show or promise them.**

### 4. Decide and sign (1.5 min)

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** you are still on the drawing
- **Click:** "C · Revise and resubmit". Type in "Reason": `The accessible toilet door swings into the turning space. Change it to a sliding door.` Then "Review and sign", type `Anouk Farouk` in "Your name", then "Sign and record".
- **Say:** "The consultant answers, and signs. The answer, the name, the time and the exact file are kept together. Nobody can say later that it was never answered."
- **They see:** "C · Returned", "Comments from the review", and under "Signatures" the name Anouk Farouk marked "Valid". If it asks "Confirm it's you", press "Continue as Anouk Farouk". **The stamp on the drawing is not in this version yet.**

### 5. The weekly meeting and its task (1 min) [Preview page, still being corrected]

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** Communication > Weekly meeting minutes, then Communication > Actions register
- **Click:** On the minutes list point at "Weekly progress meeting no. 14". Then in the register open "ACT-LH-203" (type 203 in "Search").
- **Say:** "This was said in a weekly meeting. It became a task for one person at once. On Tuesday the consultant checked it, it was not done, and it says so. Nobody argues about who said what. This page is an example."
- **They see:** "Report the facade embed survey for L3 to L6", "Checked, not done", and the history: said in the meeting, became a task for Dina Karlsson, checked on Tuesday 15 Dec 2026: "The survey of L5 and L6 is still missing."

### 6. Arabic (0.5 min)

- **Signed in as:** Consultant (Anouk Farouk)
- **Menu:** any page of the project
- **Click:** "العربية" at the top of the page, beside "English". To go back, "English".
- **Say:** "And the same system in Arabic."
- **They see:** The menu and the page turn to right to left. Names of companies and some example texts stay in English.

## Finish the story, if he wants to see the answer come back (4 minutes)

This is all real. Do it only if there is time. Keep the file `ARC-SD-501-B.pdf` on your desktop (it is in `apps/api/demo-files/drawings/`). Start it only after step 4 of Path A or B (decide and sign).

| Step | Window | Do this | Say |
| --- | --- | --- | --- |
| 1 | Dina Karlsson | **Submittals**, **All**, type `toilet` in the search box, open **SUB-LH-0014** | "The contractor sees the answer and the reason at once." |
| 2 | Dina | **Start new revision**, then confirm | "He does not start again. It is revision 2 of the same record." |
| 3 | Dina | Under **What the file is** choose **Drawing**, choose the file `ARC-SD-501-B.pdf`, **Upload**, wait for **Ready** (up to half a minute) | "The door now slides." |
| 4 | Dina | **Submit**, then confirm | "His own checker sees it before it leaves the company." |
| 5 | Faris Delacroix | Open the same record, **A · Approved**, **Record decision**, confirm | "Checked inside the contractor." |
| 6 | Anouk Farouk | Open it, **A · Approved**, **Review and sign**, type your name as shown, **Sign and record** | "Approved and signed. Both answers stay on the record." |

If it asks **Confirm it's you**, press **Continue as Anouk Farouk**.

## If he wants to see a drawing

**Drawings**, then **DWG-LH-0001**: the typical floor plan at full A1. Zoom with **+**, and show that the current revision is marked and can be downloaded. This is a real page.

## Ten questions he will ask

1. **Is it all finished?** "No. Drawings, submittals, review and signature work today. The pages marked Preview are examples of the screens we are building, filled with invented data."
2. **Where is my data?** "This demo holds only invented data. It is not the place where your data would be. Each client gets his own copy and his own installation, and we plan to host it in the UAE. The host is not chosen yet."
3. **Do other companies see my data?** "You do not share a system with other clients. Inside your project, each company sees only what concerns it."
4. **Who sees the money?** "The contractor's claim amounts are his. The client and the consultant see where each claim is and how late it is. They do not see subcontractor money."
5. **Do subcontractors log in?** "No. The main contractor submits for them and sends them the answer."
6. **Is it in Arabic?** "Yes, one click, and it reads right to left. Names and some example texts are still in English."
7. **Can I print?** "You can open a drawing and save it. A printed copy that carries the stamp and tells you whether it is still current is not ready."
8. **Does it work on a phone?** "The pages open in a phone's browser. A phone app for the site is not in this demo."
9. **Can it use my forms, my logo, my words?** "Each client's copy carries his own name, logo, colours and labels. Your forms we would look at together."
10. **What does it cost, and when can I have it?** "I come back to you with that."

## Five things not to click or say

1. Do not click **Home** (it leaves the project) and do not open **Quality**, the single item near the top: it is empty. Use **Quality and safety**.
2. Do not say that a **Preview** page is finished, and do not type or press buttons in one.
3. Do not press reload again and again. The server answers "too many requests" and you must wait a minute.
4. Do not jump from the fire alarm example to the register under **Submittals**. The numbers there are different.
5. Do not promise a date, a price, a stamp on the drawing, or that anything is approved by an authority. The government inspections shown are invented.

## If something goes wrong

- A page stays empty: choose the project at the top again. Reload once, only if needed.
- A file says it is still being prepared: wait, and talk about the next point.
- You are signed out (after 30 minutes without use): choose your card again.
- The record is already answered: show it as it is. The answer, the name and the signature are the point.
