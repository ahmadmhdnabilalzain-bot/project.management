# Upgrades beyond the blueprint

These are additions the leader proposes under L-015 to make the product the
only tool a site needs (L-016). Each gets an ID (U-NN) that module specs
reference. **Release** is the earliest planned delivery.

## Platform-wide

| ID | Upgrade | Why it matters | Release |
| --- | --- | --- | --- |
| U-01 | **Universal attachments** on every record: files, photos, video, voice notes, drawings, with versioning, previews, OCR (Arabic and English) and bulk upload | Owner requirement (L-016). Ends "the photo is on someone's WhatsApp" | R1 |
| U-02 | **Universal search** across all records and document text, filtered by project, location and type | Finding the right drawing or letter in seconds is the core daily need | R1 |
| U-03 | **Configurable approval engine**: multi-step chains across organisations (contractor → consultant → developer), parallel and serial steps, delegation, SLA clocks, escalation and "ball in court" view | Approvals by consultants and developers are first-class (L-023) | R1 |
| U-04 | **My Work inbox**: one queue per user across all modules, with due dates and overdue alerts | Nobody hunts through modules for their tasks | R1 |
| U-05 | **Drawing pins**: place an RFI, NCR, snag, observation or photo at a coordinate on a drawing sheet, carried forward across revisions | Location context ends ambiguity | R1 |
| U-06 | **QR everywhere**: QR codes on rooms and areas, assets, material batches and printed drawings. Scanning a drawing shows instantly whether it is the current revision | Stops work from superseded drawings, a common cause of rework | R1 |
| U-07 | **Forms builder**: no-code custom checklists and forms, with conditional logic, signatures and photos, that feed into reports | Lets each company digitise any remaining paper form | R1 (basic), R2 (advanced) |
| U-08 | **Party portals**: scoped access for consultants, developers, subcontractors and suppliers, and secure transmittal links for occasional external recipients | Every party works in one place without seeing others' private data | R1 |
| U-09 | **Notifications hub**: in-app, email, push and WhatsApp Business, with digests and quiet hours | UAE sites run on WhatsApp, so we meet users there | R1 (in-app, email), R2 (push, WhatsApp) |
| U-10 | **Dashboards and scheduled reports**: per-role dashboards, a portfolio view, Excel and PDF export, emailed report schedules, OData/BI connector | Developers and consultants monitor without asking for reports | R1 (core), R2 (BI) |
| U-11 | **Multilingual worker content**: toolbox talks, inductions and safety notices in Urdu, Hindi, Bengali, Malayalam, Tagalog and Nepali, alongside English and Arabic | Safety messages workers actually understand | R2 |
| U-12 | **Data import and migration kit**: Excel templates plus importers from common tools (Procore, Aconex and others) for onboarding | Switching cost is the main adoption barrier | R2 |
| U-13 | **Public API and webhooks** with OpenAPI docs and per-tenant API keys | Customers integrate their own systems | R2 |
| U-14 | **Digital signatures**: drawn or typed signatures on mobile, with UAE PASS readiness for legally strong signing | Paperless approvals that hold up in disputes | R1 (basic), R4 (UAE PASS) |

## Site operations

| ID | Upgrade | Why it matters | Release |
| --- | --- | --- | --- |
| U-15 | **Weekly site meetings**: recurring meetings with agenda templates, attendance, minutes (MoM), decisions and action items linked to records, distribution with acknowledgement, and carry-forward of open items (L-024) | Meetings drive the site, and their actions get lost on paper | R1 |
| U-16 | **Live site progress report**: continuously updated physical progress, S-curves, manpower, key photos, milestones, delays and look-ahead, exported in government and authority formats (L-025) | Replaces manual monthly report assembly and gives developers live visibility | R1 |
| U-17 | **Weather auto-capture**: the DSR records official weather, heat index and sandstorm or rain events automatically | Contemporaneous evidence for EOT claims, plus heat-stress automation | R1 |
| U-18 | **Geofenced, time-stamped evidence**: photos keep EXIF location and time plus a server timestamp, with an optional tamper-evident watermark | Photos stand as evidence in claims and disputes | R1 |
| U-19 | **Site logistics booking**: crane, hoist, loading bay, gate and delivery slots, plus vehicle and visitor passes (with an Emirates ID scan option) | Coordinates congested sites and gives gate security a list | R2 |
| U-20 | **Photo timeline, 360° capture and drone overlays**: progress imagery per location over time | Remote progress verification for developers and consultants | R2 |
| U-21 | **Competency-aware permits**: a permit to work is checked against workers' valid certificates, and lifting is checked against valid crane inspections | Prevents the classic serious-incident precursors | R2 |
| U-22 | **IoT and telematics**: concrete maturity sensors, noise and dust monitors, equipment telematics and time-lapse cameras | Automatic data instead of manual logs | R4 |

## Commercial, resources and closeout

| ID | Upgrade | Why it matters | Release |
| --- | --- | --- | --- |
| U-23 | **Delay-event evidence chain**: every delay event links its contemporaneous records (DSRs, letters, photos, weather, RFIs) automatically for EOT submissions | Claims are won on records | R2 |
| U-24 | **Cash-flow forecasting** from schedule, IPCs, payment terms and PDCs | Contractors and developers manage liquidity | R2 |
| U-25 | **Bid/no-bid scoring and win/loss analytics** on tenders | Better tender selection | R2 |
| U-26 | **Joint-venture projects** with JV partner shares in cost and revenue | Common on UAE mega-projects | R4 |
| U-27 | **Vendor and subcontractor scorecards** built from real performance data (NCRs, delays, safety) | Objective pre-qualification | R3 |
| U-28 | **COBie handover export** of assets, warranties and O&M data | Clean handover to the project owner (no facility-management features, L-042) | R4 |
| U-29 | **Embodied-carbon dashboard** for concrete and steel from delivery data, with EPD references | Green-building credits and client reporting | R4 |
| U-30 | **Lessons-learned library** across projects | Organisational memory | R3 |

## AI assistant (L-017, ADR-0008)

| ID | Upgrade | Why it matters | Release |
| --- | --- | --- | --- |
| U-31 | Drawing reading: title-block extraction, register auto-fill, revision comparison | Removes manual data entry | R5 |
| U-32 | BOQ extraction from PDF and Excel into structured items, with rate suggestions from history | Speeds up tenders | R5 |
| U-33 | Submittal-versus-specification compliance check, with cited clauses | Faster, more consistent reviews | R5 |
| U-34 | Bilingual drafting of letters, RFIs, MoM and progress narratives | Saves hours per week | R5 |
| U-35 | Natural-language questions over project data ("how many WIRs were rejected this month and why?") | Self-serve insight for developers | R5 |
| U-36 | Photo understanding: progress recognition and safety-hazard spotting | Early warnings | R5 |
| U-37 | Contract Q&A on FIDIC and particular conditions, plus notice-deadline alerts | Avoids time-barred claims | R5 |
