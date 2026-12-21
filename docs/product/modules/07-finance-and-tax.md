# 07. Finance, VAT and corporate tax

- **Spec owner:** worker session (Sonnet)
- **Blueprint coverage:** §12 (12.1 Construction accounting and cost control, 12.2 UAE VAT and corporate tax, 12.3 Multi-currency and treasury) of `docs/product/source/uae-construction-pm-module-blueprint.md`. Touches §11 (IPCs, subcontract payments), §9.2 (customs), §16 (escrow, owned by spec 05) and §17.3 (ERP, owned by spec 01) only where they feed or consume finance data.
- **Upgrades covered:** U-24 (cash-flow forecasting, inputs and PDC data), U-26 (joint-venture shares, hooks only), U-14 (signatures on financial approvals), U-10 and U-13 (finance dashboards and API). This spec owns no new upgrade.
- **Ledger:** L-020 (multi-tenant SaaS), L-023 (all parties first-class), L-026 (RBAC plus ABAC), L-016 (attachments everywhere), L-014 (blueprint is scope), L-061 (no subcontractor users), L-062 (no payment claim amounts for the client or the consultant)
- **Status:** Draft

> **Tax and accounting disclaimer.** This spec is an engineering input, not tax or accounting advice. Every item marked **[TAX REVIEW]** must be reviewed by a UAE-licensed tax adviser (VAT, corporate tax, transfer pricing) or by the customer's auditor (IFRS 15, IAS 21, IAS 37) before it ships. Anything marked **UNVERIFIED** could not be confirmed against an official source on 2026-12-07 and must not be implemented as a hard rule until it is.

## 1. Purpose and outcomes

Finance in this product is **project-centric**. It is not a replacement for the customer's corporate general ledger (VISION non-goal). It gives every party the money view of the project they are entitled to see, produces compliant tax documents from certified commercial events, and posts clean journals to the customer's ERP.

| Party | Outcome | Measure |
| --- | --- | --- |
| **Main contractor** | Knows margin and cash position per project before month-end; issues a compliant VAT tax invoice for every certified IPC without re-keying | Budget, committed, actual and cost-to-complete visible per cost code within 1 business day of the transaction; 100% of certified IPCs have a tax invoice draft within 1 minute of certification; zero tax invoices issued later than 14 days after the date of supply |
| **Subcontractor** | No user (L-061). The main contractor validates and enters its payment applications and VAT invoices | Rejection rate for invoices failing mandatory VAT particulars under 2% after the first 3 months |
| **Consultant / PMC** | Confirms the certification step of a payment claim and sees its stage, due date and days late, never its amount (L-062) | Certification SLA clock visible |
| **Developer / client** | Sees payment claim status (never amounts, L-062), and works with its own books: budget, its own PDCs and input VAT on invoices it receives outside claims | Payment due dates and days late visible per claim |
| **Finance team (any party)** | Closes the project period faster; revenue (IFRS 15), WIP and over/under billing are computed from project data, not rebuilt in Excel | WIP schedule generated in under 5 minutes per period; ERP journal batch balances by currency on first export |

Out of scope for this spec and named here so nobody assumes otherwise: statutory financial statements, the corporate general ledger, fixed assets, payroll accounting (WPS is spec 06), bank statement reconciliation, VAT return filing through EmaraTax (the engine prepares the figures, the user files), corporate tax return filing, and hedge accounting.

## 2. Scope by release

The blueprint places finance in R4 (VISION). That cannot hold for everything: IPCs ship in R2 (spec 05), and an IPC that is certified but cannot become a compliant tax invoice forces customers back to Excel. The UAE e-invoicing mandate is phased from 1 January 2027 (section 7). The split below is justified in section 13.

Requirement IDs follow `docs/product/README.md`: `BP-12.2.1a` is the first nested bullet under the second subsection's first top-level bullet. **All 10 blueprint IDs of §12 are listed.**

| Capability | Blueprint ref / Upgrade | Release | Notes |
| --- | --- | --- | --- |
| Project cost breakdown (cost codes with direct and indirect classes), cost-code mapping to BOQ and WBS (`cost_code` is owned here, and `wbs_node.cost_code_id` in spec 01 is a foreign key to it) | BP-12.1.1 | **R2** | Native, linked to BOQ (spec 05). Labour, material, plant, subcontract classes are the direct set; preliminaries, staff, insurance, financing are the indirect set |
| Budget baseline, budget revisions, committed cost from **subcontracts and approved VOs** | BP-12.1.2 | **R2** | Subcontract commitments exist in R2 (spec 05). Purchase-order commitments arrive with procurement in R3 |
| Committed cost from **purchase orders**, goods receipts and accruals; payroll and plant actuals | BP-12.1.2 | **R3** | Needs spec 06 modules. Same data model, new commitment sources |
| Actuals: native accruals from certified subcontract payment certificates (`sub_payment`, `SPC-`), plus actuals imported from the customer's ERP | BP-12.1.2, BP-17.3.1 | **R2** (import and accrual), **R3** (goods receipt, payroll) | Source reference prevents double counting (R-10) |
| Cost-to-complete (CTC), estimate at completion (EAC), variance at completion, forecast approval workflow | BP-12.1.2 | **R2** | Feeds U-24 cash-flow forecasting |
| IFRS 15 revenue recognition: input method, output method, contract modifications, loss provisions | BP-12.1.3 | **R4** | Needs 3 or more months of R2 cost and IPC history to validate. Specified here so R2 data is captured correctly |
| WIP schedule and over/under-billing (contract asset and liability) | BP-12.1.3 | **R4** | A simple billed-versus-certified view ships in R2 as part of the IPC register |
| 5% VAT rule pack (rate, date of supply, tax invoice particulars, thresholds) | BP-12.2.1 | **R2** | Data, not code (ADR-0006) |
| Tax invoice and tax credit note generation on IPC certification (output VAT) | BP-12.2.1a | **R2** | Includes retention handling per tenant policy **[TAX REVIEW]**, bilingual layout, gap-free numbering per TRN, 14-day issue clock |
| Time of supply engine for IPCs, retention release, advances and final account | BP-12.2.1a | **R2** (IPCs, advances, credit notes), **R4** (full retention and final account scenarios) | **[TAX REVIEW]** |
| E-invoicing readiness: PINT-AE data fields, ASP hand-off interface, e-invoice status on the tax invoice record | BP-12.2.1a | **R2** | Product is not an ASP. It transmits to the customer's Accredited Service Provider (section 10). Date risk in section 13 |
| Input VAT capture on supplier and subcontractor invoices, recoverability flag | BP-12.2.1c | **R2** (subcontractor invoices), **R3** (supplier invoices) | Follows the spec that creates the invoice |
| TRN capture and validation: format check, evidence of FTA verification, status and re-check dates | BP-12.2.1c | **R2** | Manual verification with stored evidence. No official API verified (section 7) |
| Reverse charge on imported goods (customs link) | BP-12.2.1b | **R3** | Needs customs entries from spec 06 (§9.2) |
| Reverse charge on imported services (foreign consultants, software) | BP-12.2.1b | **R4** | Standalone, needs only a vendor invoice and place-of-supply classification **[TAX REVIEW]** |
| VAT return worksheet: output, input, reverse charge and adjustments per tax period and legal entity | BP-12.2.1 | **R4** | Prepares figures only. Filing stays in EmaraTax |
| Corporate tax: project profitability, expense tagging (fines, entertainment, other), disallowed-expense schedule | BP-12.2.2 | **R4** | Tags can be captured from R2 so history is not lost |
| Transfer pricing register for inter-company plant and labour charges, documentation checklist and threshold monitor | BP-12.2.2 | **R4** | Evidence store plus alerts. No benchmarking engine |
| Base currency AED, rate tables, foreign-currency transactions (USD, EUR, GBP, CNY, SAR) | BP-12.3.1 | **R2** (rate tables, foreign-currency subcontracts and POs captured in original currency), **R4** (FX gain and loss) | AED rate is data, not a constant |
| Realised and unrealised FX gain and loss, period revaluation | BP-12.3.1 | **R4** | **[TAX REVIEW]** and auditor review |
| PDC register with maturity forecasting | BP-12.3.2 | **R2** | Issued and received PDCs, bank profiles, forecast feeds U-24 |
| PDC lifecycle events (deposit, clear, bounce, replace), bank clearance calendar | BP-12.3.2 | **R2** (core), **R4** (bank-file import, escrow link) | |
| Cash-flow forecast inputs (IPC certification and payment dates, PDC maturities, subcontract payment terms) | U-24 | **R2** | Owned by spec 05, supplied by this spec |
| ERP posting interface: canonical journal batch, mapping tables, idempotent export, acknowledgement | BP-17.3.1 (consumer of §12) | **R2** (generic CSV and JSON), **R4** (SAP, Oracle Fusion, Dynamics 365, Odoo connectors) | Blueprint 17.3.1 is owned by spec 01. Finance defines the journal contract |
| Native general ledger | VISION non-goal | **Decision gate in R4** | Options analysed in section 13. Default is no native GL |
| JV partner share in cost and revenue | U-26 | **R4** | Model carries `jv_share` hooks from R2; no logic |
| Developer escrow drawdown and unit-sale collections | BP-16.0.1 (spec 05) | Not in this spec | Finance supplies PDC and payment records only |

## 3. Users, roles and permissions

Authorisation follows ADR-0005: the role grants actions (`resource:action`), attribute conditions narrow scope, and **all fields in this module are high-sensitivity**. A consultant or developer never sees a contractor's internal budget, cost, margin, EAC or rates unless the contractor explicitly shares a report with them. Deny by default.

### 3.1 Roles by party

| Party | Roles (templates, tenants can customise) |
| --- | --- |
| Developer / client | Finance Manager, Project Director (read claim status and confirm payment steps, never amounts), Tax Officer |
| Consultant / PMC | Quantity Surveyor (confirms claim steps), Resident Engineer (read claim status only) |
| Main contractor | CFO / Finance Manager, Project Accountant, Cost Controller, Commercial Manager / QS, Project Manager, Tax Officer, Treasury Officer |

### 3.2 Action matrix

**Tax invoices and claim amounts (L-062).** A tax invoice shows the claim amount, so `taxinvoice` records are read by the issuing organisation only. An invoice the contractor issues for a claim reaches the client outside the product, or as an entry the client's finance staff make in their own books. The product never shows the contractor's row to another party, and no consultant role holds a `taxinvoice` permission.

The Resident Engineer is a read-only role here: they see payment claim status and nothing else in finance. The Cost Controller has no `margin:view` by default (they see cost, commitment and CTC through `forecast:view` and `forecast:submit`, but rates and margin stay masked until a tenant grants it). No developer or consultant role reads a contractor's claim amount or the tax invoice raised for it (L-062, spec 05 section 5.0). There is no subcontractor column: subcontractors have no user (L-061).

Legend: **C** create, **V** view, **E** edit, **S** submit, **R** review, **A** approve, **X** export, **—** no access. A letter in brackets is a narrowing condition: (own) own organisation's records only, (cert) certified and shared values only, (proj) only assigned projects, (sub) only the subcontractor's own packages.

| Action (permission) | Developer Finance | Developer Director | Consultant QS | Consultant Resident Engineer | Contractor Finance | Contractor Accountant | Contractor Cost Controller | Contractor QS / PM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Cost codes and budget (`budget:view`, `budget:edit`, `budget:approve`) | V (own) | V (own) | — | — | V, A | V | V, E, S | V (proj) |
| Committed cost and actuals (`commitment:view`, `actual:view`) | V (own) | V (own) | — | — | V | V, E | V | V (proj) |
| Forecast and CTC (`forecast:view`, `forecast:submit`, `forecast:approve`) | — | — | — | — | V, A | V | V, S | V, S (proj) |
| Revenue recognition run (`revenue:run`, `revenue:approve`) | V (own, own books) | — | — | — | R, A | C | V | — |
| WIP and over/under billing (`wip:view`) | — | — | — | — | V | V | V | V (proj) |
| Tax invoice (`taxinvoice:create`, `taxinvoice:issue`, `taxinvoice:cancel`) | C, A for own invoices | — | — | — | A | C, E | — | C (proj, from certified IPC) |
| Tax invoice view (`taxinvoice:view`) | — | — | — | — | V | V | — | V (proj) |
| Vendor invoice and input VAT (`vendorinvoice:capture`, `vendorinvoice:approve`) | C, A | — | — | — | A | C, E | — | R (proj) |
| TRN registry (`trn:view`, `trn:verify`, `trn:override`) | V, verify | V | — | — | V, verify | verify | — | V |
| VAT ledger and return worksheet (`vat:view`, `vatreturn:prepare`, `vatreturn:approve`) | V, prepare | — | — | — | V, A | prepare | — | — |
| Reverse charge (`rcm:review`, `rcm:approve`) | R, A | — | — | — | A | R | — | — |
| Corporate tax tags and schedule (`ct:tag`, `ct:approve`) | C, A | — | — | — | A | C | tag (proj) | — |
| Transfer pricing register (`tp:view`, `tp:manage`) | V, manage | — | — | — | manage | V | — | — |
| FX rates and revaluation (`fx:manage`, `fx:revalue`, `fx:approve`) | manage | — | — | — | A | revalue | — | — |
| PDC register (`pdc:view`, `pdc:create`, `pdc:edit`) | C, E (issued, own) | V (own) | — | — | C, E | C, E | — | V (proj) |
| Journal batch (`journal:review`, `journal:approve`, `journal:export`) | R, A, X | — | — | — | A, X | R, X | — | — |
| ERP connector and account mapping (`erp:configure`) | configure | — | — | — | configure | — | — | — |
| Period close and lock (`period:close`, `period:reopen`) | A | — | — | — | A | C | — | — |
| Margin, EAC, CTC and rates (`margin:view`), high-sensitivity | V (own books only) | — | — | — | V | — | V | — |
| Over-commitment override (`budget:override`) | — | — | — | — | A (reason required) | — | — | — |
| Early PDC deposit (`pdc:early_deposit`) | A (reason required, own PDCs) | — | — | — | A (reason required) | — | — | — |
| Finance policy settings: retention VAT mode, rejection path, TRN re-check months (`vatpolicy:configure`) | configure | — | — | — | configure (after TAX REVIEW sign-off recorded) | — | — | — |

### 3.3 Scope and attribute rules

- **Organisation-scoped (legal entity, not project):** VAT registration and TRN, VAT periods, VAT return worksheet, corporate tax tags and schedule, transfer pricing register, FX rate tables, revaluation, ERP connector, account mapping, tax invoice numbering sequence, period close.
- **Project-scoped:** cost codes, budget, commitments, actuals, forecast, revenue contract and WIP, tax invoices and credit notes (they belong to the project and the legal entity), PDCs, vendor invoices.
- **ABAC conditions used:** project membership; party and organisation; subcontract package (the main contractor's users are narrowed to their packages); legal entity (a user may be limited to one TRN); workflow state (the approver acts only on items assigned to them); amount band (for example, journal approval above a tenant limit needs a second approver); sensitivity (margin, EAC and rates are hidden unless `margin:view`).
- **Segregation of duties (enforced, not advisory):** the user who creates a tax invoice cannot approve its cancellation; the user who prepares a journal batch cannot approve it; the user who verifies a TRN override cannot be the one who captured the vendor invoice.
- **Field-level masking:** unit rates, margin, EAC and CTC are masked for any role without `margin:view`. Masking applies in exports, API responses and AI context (ADR-0008).
- **No labourer access** (L-026). Labour cost reaches finance only as aggregated cost transactions from spec 06.

### 3.4 Tax officer and Treasury officer duties

Both roles appear in the workflows of section 5 but have no template in spec 01 yet. This table states what each does. The permissions they need that already exist in the catalogue are named. Anything else is requested from spec 01 in the pull request and is not referenced here until the catalogue has it.

| Role | Party | Duties | Existing permissions used |
| --- | --- | --- | --- |
| **Tax officer** | Contractor, Developer | Verifies each TRN and keeps the evidence (J-7). Clears tax invoice drafts that a rule flagged for review (5.1). Opens and decides the correction of an invoice rejected by the ASP (R-31). Reviews reverse-charge entries. Prepares the VAT worksheet per tax period and legal entity and works the exceptions list (J-6). Tags expenses for corporate tax and maintains the transfer pricing register. Reads the TRN exceptions report and the 14-day breach list | `taxinvoice:view`, `trn:view`, `trn:verify`, `vat:view`, `vatreturn:prepare`, `rcm:review`, `ct:tag`, `tp:view`, `tp:manage` |
| **Treasury officer** | Contractor | Registers issued and received PDCs with the cheque image and keeps their status current (J-5, 5.3). Records receipts and payments, including those created when a PDC clears. Maintains bank profiles (clearing lag, cut-off, banking calendar). Keeps FX rate tables up to date and imports the CBUAE VAT rate table with approval. Reads the maturity forecast and the cash-flow forecast | `pdc:view`, `pdc:create`, `pdc:edit`, `fx:manage`, `cashflow_forecast:view` |

Separation of duties still holds (3.3): the Tax officer who verifies or overrides a TRN cannot be the person who captured that vendor invoice, and early deposit of a PDC stays with the Finance manager (`pdc:early_deposit`).

## 4. Domain model

Multi-tenant: every row carries `tenant_id` (the host organisation). A `legal_entity` (a tenant can have several, each with its own TRN) owns tax documents. A project is hosted by one tenant (ADR-0005).

Conventions applied here (glossary C-21, C-23, C-32, C-33):

- **Names.** Entity and field names are singular `snake_case` table and column names as in `docs/product/GLOSSARY.md`. Prose may use plain words.
- **Money.** Every money field is `<name>_minor` (an integer in minor units) plus a `currency` code. When the currency is not AED, the row also stores `aed_amount_minor` and the `fx_rate` used. VAT-exclusive and VAT amounts are separate fields. No column name carries a unit suffix other than `_minor`.
- **Approvals.** Every approval runs on the platform `workflow_instance` (spec 01). Domain rows hold `workflow_instance_id` and the outcome the engine writes. There are no parallel approval tables.
- **Identifiers.** Each ID follows `<TYPE>-<SCOPE>-<SEQ>` (spec 01 §4.3) and states its scope: `<project>`, `<LE>` (legal entity) or `<tenant>`. Rows with `system` have no business ID.
- **Row counter.** The concurrency counter is `row_version` (01 §4.1). Business revision numbers are named for what they are (`issue_no`, `last_revision_id`).
- **Rule packs.** Every calculated row stores `rule_pack_version` (glossary C-26).

### 4.1 Entities

| Entity (table) | Key fields | Identifier / numbering |
| --- | --- | --- |
| `legal_entity` | `organisation_id` (an organisation owned by the tenant, flag `organisation.tenant_owned` in 01 §4.2; the TRN is held on `organisation.trn`), `name_en`, `name_ar`, `vat_group_id` (optional), `base_currency`, `financial_year_end`, `erp_company_code`, `jurisdiction_profile` | `LE-<tenant>-<seq>` |
| `party_tax_profile` | `organisation_id` (the TRN and trade licence are read from `organisation`), `legal_entity_id` (optional), `trn_status` (`UNVERIFIED`, `VERIFIED`, `INVALID`, `EXPIRED`), `verified_on`, `verified_by`, `evidence_document_version_id`, `vat_registration_type`, `tax_registered` | one per organisation and legal entity |
| `cost_code` (**owned by this spec**) | `code`, `name_en`, `name_ar`, `cost_class` (`DIRECT_LABOUR`, `DIRECT_MATERIAL`, `DIRECT_PLANT`, `DIRECT_SUBCONTRACT`, `INDIRECT_PRELIM`, `INDIRECT_STAFF`, `INDIRECT_INSURANCE`, `INDIRECT_FINANCING`, `OTHER`), `parent_id`, `boq_item_ref`, `erp_account_key`. Spec 01's `wbs_node.cost_code_id` is a foreign key to this table, so a WBS node points to its cost code and finance never copies WBS fields | `CC-<project>-<code>` |
| `budget_line` | `cost_code_id`, `wbs_node_id` (optional), `lbs_node_id` (optional), `original_minor`, `approved_changes_minor`, `current_minor`, `currency`, `last_revision_id` | `BL-<project>-<seq>` |
| `budget_revision` | `reason`, `lines[]`, `status`, `workflow_instance_id` | `BR-<project>-<seq>` |
| `commitment` | `source_type` (`subcontract`, `po`, `vo`), `source_id`, `cost_code_id`, `wbs_node_id`, `currency`, `original_minor`, `approved_changes_minor`, `open_minor`, `vat_recoverability` | `CM-<project>-<seq>` |
| `actual_cost` | `source_type` (`ACCRUAL_CERTIFIED`, `GRN`, `PAYROLL`, `PLANT`, `PERMIT_FEE`, `ERP_IMPORT`, `MANUAL_JOURNAL`), `source_ref` (unique per source type), `cost_code_id`, `wbs_node_id`, `commitment_id`, `amount_minor` (excluding recoverable VAT), `irrecoverable_vat_minor`, `currency`, `period`, `reimbursable` (for `PERMIT_FEE` re-billing). The earned-value AC in spec 03 is the sum of `actual_cost` per `wbs_node` | `AC-<project>-<seq>` |
| `cost_forecast` | `cost_code_id`, `ctc_minor`, `currency`, `method` (`COMMITMENT_BASED`, `QUANTITY_BASED`, `MANUAL`), `basis_note`, `issue_no`, `status`, `workflow_instance_id` | `CTC-<project>-<seq>` |
| `revenue_contract` | A 1:1 accounting view of `contract` (spec 05). `contract_id`, transaction price (`original_minor`, `variations_minor`, `variable_consideration_minor`, `currency`), `method` (`INPUT_COST`, `OUTPUT_SURVEY`, `MILESTONE`), `milestone_ids[]` (spec 03 `milestone`, for the milestone method), `performance_obligations` (default 1), `modification_history` | `RC-<project>` |
| `revenue_run` | `period`, `revenue_contract_id`, inputs snapshot (`cost_to_date_minor`, `eac_minor`, `survey_pct`), `rule_pack_version`, outputs (`cumulative_revenue_minor`, `period_revenue_minor`, `contract_asset_minor`, `contract_liability_minor`, `loss_provision_minor`), `status`, `workflow_instance_id` | `RR-<project>-<yyyymm>` |
| `tax_invoice` | `legal_entity_id`, `number`, `issue_date`, `date_of_supply`, supplier and recipient (`organisation_id`, name, address, TRN as printed), `lines[]` (`description`, `quantity`, `unit_price_minor`, `discount_minor`, `taxable_minor`, `rate`, `vat_minor`), `currency`, `total_aed_minor`, `fx_rate`, `source` (IPC, advance, final account, retention release, manual), `rcm_statement`, `e_invoice_status`, `asp_message_id`, `ipc_id`, `rule_pack_version`, `workflow_instance_id` | `TXI-<LE>-<yyyy>-<seq>`, gap-free per legal entity |
| `tax_credit_note` | As `tax_invoice`, plus `tax_invoice_id` and `reason` | `TCN-<LE>-<yyyy>-<seq>` |
| `vendor_invoice` | `supplier_org_id`, `supplier_invoice_no`, `supplier_invoice_date`, `lines[]`, `vat_minor`, `recoverability`, `trn_check_result`, `spc_id` or `po_refs[]`, `match_status` (set from the match result, see 5.2), `status`, `workflow_instance_id`. Spec 07 owns the invoice and its status | `VINV-<project>-<seq>` |
| `vat_ledger_entry` | `legal_entity_id`, `tax_period`, `direction` (`OUTPUT`, `INPUT`, `RCM_OUTPUT`, `RCM_INPUT`), `taxable_minor`, `vat_minor`, `rate_code`, `date_of_supply`, `source_document`, `rule_pack_version` | system |
| `reverse_charge_entry` | `source` (customs entry or foreign vendor invoice), `supplier`, `value_minor`, `tax_minor`, `date_of_supply`, `evidence_required[]`, `status` | `RCE-<LE>-<seq>` |
| `ct_tag` | `source_ref` (cost transaction or vendor invoice line), `treatment` (`DEDUCTIBLE`, `ENTERTAINMENT_50`, `NON_DEDUCTIBLE_FINE`, `NON_DEDUCTIBLE_OTHER`, `REVIEW`), `reason`, `tagged_by`, `approved_by` | system |
| `tp_transaction` | `counterparty_org_id` (related party), `type` (plant hire, labour supply, management charge, other), `amount_minor`, `currency`, `pricing_method`, evidence, `arms_length_conclusion`, `period` | `TP-<LE>-<yyyy>-<seq>` |
| `fx_rate` | `currency_pair`, `rate`, `source`, `valid_from`, `valid_to`, `rate_type` (`BOOKING`, `PERIOD_END`, `VAT`) | system |
| `fx_revaluation` | `period`, monetary item set, `closing_rate`, `unrealised_minor`, `reversal_flag`, `workflow_instance_id` | `FXR-<LE>-<yyyymm>` |
| `payment` (**owned by this spec**, see 5.3 and glossary gap G-08) | `direction` (`RECEIPT`, `PAYMENT`), `record_ref` (an IPC, `sub_payment`, `vendor_invoice`, `buyer_instalment`, `escrow_drawdown` or `po`), `amount_minor`, `currency`, `value_date`, `method`, `pdc_id` (optional), `bank_reference` | `PMT-<project>-<seq>` (proposed, glossary row needed) |
| `pdc` | `direction` (`ISSUED`, `RECEIVED`), `cheque_no`, `bank`, `account`, `payer_org_id`, `payee_org_id`, `amount_minor`, `currency`, `cheque_date`, `maturity_date`, `record_ref` (IPC, `sub_payment`, invoice), `status`, `expected_clearing_date`, `bounce_reason` | `PDC-<project>-<seq>` |
| `pdc_event` | `pdc_id`, `event_type`, `event_date`, `actor_id`, `note`, attachment | append-only |
| `bank_profile` | `bank`, `clearing_lag_days`, `cutoff_time`, `calendar_ref` (a 01 `calendar` of kind `banking`) | per tenant |
| `journal_batch` | `legal_entity_id`, `period`, `source_modules[]`, `status`, `totals_by_currency`, `idempotency_key`, `erp_target`, export file, acknowledgement, `workflow_instance_id` | `JB-<LE>-<yyyymm>-<seq>` |
| `journal_line` | `journal_batch_id`, `account_key`, `debit_minor`, `credit_minor`, `currency`, `aed_amount_minor`, `project_id`, `cost_code_id`, `wbs_node_id`, `tax_code`, `party_org_id`, `source_ref`, `narrative` | system |
| `account_mapping` | internal key to ERP account, tax code and dimension, effective-dated | per connector |
| `period_close` | `legal_entity_id`, `period`, `status` (see 5.4), `locked_at`, `workflow_instance_id` | `system` |

### 4.2 Attachments, links, location and audit

| Entity | Attachments (ADR-0007) | Bidirectional links | Location (LBS) | Audit |
| --- | --- | --- | --- | --- |
| `tax_invoice`, `tax_credit_note` | Yes (signed PDF, XML, ASP receipt) | IPC, contract, subcontract, payment, PDC | Project level; lines can carry an LBS node | Yes, immutable after issue |
| `vendor_invoice` | Yes (supplier invoice scan, TRN verification evidence) | Subcontract payment certificate, PO, GRN, back-charge | Yes (lines) | Yes |
| `party_tax_profile` | Yes (TRN certificate, verification screenshot) | Organisation, trade licence | N/A | Yes |
| `cost_code`, `budget_line`, `budget_revision` | Yes | BOQ, WBS node, VO | Yes | Yes |
| `commitment`, `actual_cost` | Yes | Source record, cost code, invoice | Yes | Yes |
| `cost_forecast` | Yes (basis workings) | Budget line, schedule activity | Yes | Yes |
| `revenue_contract`, `revenue_run` | Yes (auditor evidence, survey sheets) | Contract, IPC, milestone, schedule progress | Project level | Yes |
| `reverse_charge_entry` | Yes (customs statement, supplier invoice) | Customs entry, vendor invoice | N/A | Yes |
| `ct_tag`, `tp_transaction` | Yes (benchmarking, agreements) | Source cost transaction | N/A | Yes |
| `payment` | Yes (bank advice, receipt) | IPC, subcontract payment certificate, invoice, PDC, instalment | N/A | Yes |
| `pdc`, `pdc_event` | Yes (cheque image front and back, bank slip) | IPC, subcontract payment certificate, invoice, payment | N/A | Yes |
| `journal_batch` | Yes (export file, acknowledgement) | Source records via lines | N/A | Yes |
| `period_close` | Yes (close checklist, auditor sign-off) | Revenue runs, journal batches | N/A | Yes |
| `fx_rate`, `account_mapping`, `bank_profile` | No | N/A | N/A | Yes (rule or configuration change history) |

Cross-module links (VISION principle 2): a `tax_invoice` links to the IPC that triggered it, and the IPC page shows the invoice, its e-invoice status and its payment. A `pdc` links to the invoice or certificate it settles. Spec 07 has no solid (synchronous) dependency on contracts or supply chain. It reads their data from events (section 10) and exposes two ports to them: `PartyTax.status(organisationId)` and `InvoiceAndPdc.get(recordRef)` (integration map P-07 and P-08). A back-charge (spec 05) reduces the VAT-exclusive taxable amount only where the commercial rule says so **[TAX REVIEW]**.

## 5. Workflows and states

All transitions write who, when, device, the record version seen and the rule-pack version used to the immutable audit log. Notifications use the platform hub (U-09). SLA clocks use project and tenant calendars. Every SLA duration, reminder day and escalation threshold in this section is a **product default, configurable per tenant, and not a statutory rule**. The only statutory clock is the 14-day tax invoice limit (V-5).

**Approvals run on the platform engine.** Every approval step below is a `workflow_instance` of spec 01, using the templates `07.tax_invoice`, `07.vendor_invoice`, `07.period_close`, `07.journal_batch` and `07.cost_forecast` (also used for budget revisions). Spec 07 stores the outcome the engine writes and a `workflow_instance_id`, never its own approval table. Events published and consumed by each workflow are listed in section 10.

### 5.1 Tax invoice (output VAT)

```mermaid
stateDiagram-v2
    [*] --> Draft: IPC certified (system)
    Draft --> TaxReview: Flagged rule hit (system)
    TaxReview --> Draft: Tax Officer clears or edits
    Draft --> Approved: Contractor Accountant submits, Finance Manager approves
    Approved --> Issued: Number assigned and PDF locked (system)
    Issued --> SentToASP: Transmit (system, when e-invoicing active)
    SentToASP --> Delivered: ASP confirms delivery
    SentToASP --> Rejected: ASP or authority rejects
    Rejected --> Correction: Tax Officer opens correction (rule R-31)
    Correction --> SentToASP: Same number, corrected payload (format or transmission fault only)
    Correction --> Credited: Credit note for the full value, then a new invoice starts at Draft (content fault)
    Issued --> Delivered: Delivered by email or portal (e-invoicing not yet active)
    Delivered --> Paid: Payment or PDC cleared (Accountant)
    Delivered --> PartiallyCredited: Tax credit note for part of the value (Finance Manager)
    Paid --> PartiallyCredited: Credit note after payment, part of the value (Finance Manager)
    PartiallyCredited --> PartiallyCredited: Further partial credit note (Finance Manager)
    PartiallyCredited --> Credited: Cumulative credit equals invoice value
    Delivered --> Credited: Tax credit note for the full value (Finance Manager)
    Paid --> Credited: Credit note for the full value after payment (Finance Manager)
    Draft --> Cancelled: Not yet issued, Finance Manager
    Paid --> [*]
    PartiallyCredited --> [*]: Closed with a remaining creditable value
    Credited --> [*]
    Cancelled --> [*]
```

`Draft` is reachable only before `Issued` (from the IPC event, from `TaxReview`, or as the start of a replacement invoice). An invoice that has a number never returns to `Draft`.

**Triggers and events.** A draft starts from `ipc.certified` (E-42), which carries the amounts in minor units with `currency`, the VAT-relevant components, the due basis and the rule-pack version, so the payload question raised in an earlier draft of this spec is closed. Drafts for retention release start from `toc.accepted` (E-38, first-half release at taking-over) and `dlc.certified` (E-39, final retention) in R4, and `closeout.readiness_changed` (E-40) feeds the final-account readiness flag. The retention percentages and release points come from the contract terms (`contract.terms_published`, E-41) and the escrow retention key `escrow.retention_pct` is owned by spec 05 (07 reads it for retention accounting and does not define it). Spec 07 publishes `tax_invoice.status_changed` (E-64) when an invoice becomes Issued, Delivered, Rejected, Paid or Credited.

| Transition | Role | SLA and notification | Audit writes |
| --- | --- | --- | --- |
| IPC certified to Draft | System | Draft created within 1 minute. Accountant notified | IPC id, certified value, date-of-supply calculation inputs |
| Draft to Approved | Accountant submits, Finance Manager approves | Issue deadline = date of supply + 14 days (rule `vat.invoice.issue_days`). Reminders at day 7, day 12 and at breach, to Finance Manager and Tax Officer (reminder days are product defaults, configurable; the 14 days is statutory, V-5) | Field values, validation result |
| Approved to Issued | System | Number is assigned only here, so the sequence has no gaps (R-12) | Number, hash of the locked PDF |
| Issued to SentToASP | System | Retry with backoff for 24 hours, then alert Tax Officer | ASP message id, payload hash |
| Issued or Delivered to PartiallyCredited, then to Credited | Finance Manager | Credit note must reference the original invoice (R-14). The state becomes `Credited` only when the cumulative credited value equals the invoice value | Reason code, original invoice, cumulative credited value |
| Rejected to Correction | Tax Officer | Correction opened within 1 working day of rejection (product default, configurable). Alert at day 1 and escalate at day 3 | Rejection reason, ASP message id, path chosen under R-31 |
| Correction to SentToASP or Credited | Tax Officer, Finance Manager approves the credit path | The 14-day issue limit (V-5) keeps running from the date of supply, so a late correction is flagged | Old and new payload hashes, or credit note id and replacement invoice id |
| Draft to Cancelled | Finance Manager | Only allowed before number assignment. After issue, only a credit note reverses it | Reason |

### 5.2 Vendor invoice, TRN check and input VAT

```mermaid
stateDiagram-v2
    [*] --> Received: Captured by the contractor's accountant
    Received --> TrnCheck: Validate format and status (system)
    TrnCheck --> Blocked: TRN invalid or unverified past threshold
    Blocked --> TrnCheck: Tax Officer verifies or overrides with reason
    TrnCheck --> Matched: TRN valid, three-way match passes
    TrnCheck --> Exception: Mismatch in value, VAT or particulars
    Exception --> Matched: QS or Accountant resolves
    Exception --> Rejected: Returned to supplier
    Matched --> ApprovedForPayment: Finance Manager approves
    ApprovedForPayment --> Posted: Journal batch exported
    Posted --> [*]
    Rejected --> [*]
```

SLA: capture to TrnCheck result within 1 minute; Exception cleared within 3 working days (escalates to Commercial Manager); Blocked items listed on the Tax Officer's My Work inbox (U-04). Recoverability of input VAT is decided here **[TAX REVIEW]**.

**Ownership and events.** Spec 07 owns the `vendor_invoice` and its status. Spec 06 owns the three-way match function and the GRN. The invoice is captured here and published as `vendor_invoice.received` (E-67). The match result comes back as `three_way_match.evaluated` (E-63) and sets `Matched` or `Exception`. Spec 07 then publishes `vendor_invoice.matched` (E-68), and spec 06 mirrors the result onto the GRN. A subcontract payment certificate (`spc.certified`, E-43) creates the accrual (`ACCRUAL_CERTIFIED`) and an expected vendor invoice. `vendor.status_changed` (E-58) tells this workflow when a vendor is suspended. `party_tax.status_changed` (E-69) is published when a TRN becomes verified, invalid or expired, and `organisation.licence_status_changed` (E-05) feeds the payee check (R-30).

### 5.3 PDC lifecycle

```mermaid
stateDiagram-v2
    [*] --> Registered: Created with cheque details and image
    Registered --> Held: Received PDC stored (Treasury Officer)
    Registered --> Issued: Issued PDC handed over (Treasury Officer)
    Held --> Deposited: Presented to bank on or after cheque date
    Issued --> Presented: Bank presents (Treasury Officer updates)
    Deposited --> Cleared: Bank confirms
    Presented --> Cleared: Bank confirms
    Deposited --> Bounced: Returned unpaid
    Presented --> Bounced: Returned unpaid
    Bounced --> Replaced: New PDC or other payment agreed
    Held --> Returned: Returned to drawer
    Issued --> Stopped: Stopped or cancelled, Finance Manager approves
    Cleared --> [*]
    Replaced --> [*]
    Returned --> [*]
    Stopped --> [*]
```

SLAs and alerts (all **product defaults, configurable per tenant, not statutory rules**): alert 7 days and 1 working day before maturity; alert same day if an issued PDC maturity has insufficient forecast cash (U-24); alert if a held PDC is not deposited within 2 working days of its cheque date; Bounced notifies Finance Manager and the commercial owner immediately. Legal consequences of bounced cheques are a legal matter and are not encoded here **[TAX REVIEW: legal adviser]**.

**Payments and PDCs are owned here.** A `payment` record is created when a receipt or payment is recorded or when a PDC clears. Spec 07 publishes `payment.recorded` (E-65) and `pdc.status_changed` (E-66). Spec 05 consumes them: an IPC moves to Paid, a subcontract payment certificate is released under pay-when-paid, and cash-flow actuals are updated. Spec 06 consumes E-65 to close a PO. Nobody else records a payment by hand. The `bank_profile` calendar is a spec 01 `calendar` of kind `banking`.

### 5.4 Period close and revenue recognition

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> Calculated: Run revenue and WIP (Accountant)
    Calculated --> InReview: Submit for review (Accountant)
    InReview --> Calculated: Returned with comments (Finance Manager)
    InReview --> Approved: Approved (Finance Manager)
    Approved --> Exported: Journal batch exported (Accountant)
    Exported --> Locked: ERP acknowledges, period locked (Finance Manager)
    Locked --> Open: Reopen with reason (CFO, audited)
    Locked --> [*]
```

SLA: tenant-defined close calendar (default: calculation by working day 3, approval by working day 5). Locked periods reject new postings; late items post to the next open period with a visible flag (R-9). `project.status_changed` (E-08) triggers the close check: a closed project accepts no new finance postings.

### 5.5 Journal export to ERP

```mermaid
stateDiagram-v2
    [*] --> Draft: Assembled from approved events (system)
    Draft --> Validated: Balance, mapping and period checks pass
    Draft --> Invalid: A check fails
    Invalid --> Draft: Mapping or data fixed
    Validated --> Approved: Second approver (Finance Manager)
    Approved --> Exported: File or API call sent
    Exported --> Acknowledged: ERP returns document ids
    Exported --> Failed: ERP rejects or times out
    Failed --> Approved: Retry with same idempotency key
    Acknowledged --> [*]
```

### 5.6 Cost forecast approval

States: `Draft` to `Submitted` (Cost Controller) to `Approved` (Finance Manager) or `Returned`. Cost-to-complete changes above a tenant threshold (default 5% of the cost code's current budget) need the Commercial Manager as a second approver. SLA: monthly forecast submitted by working day 3. A revised budget is a `budget_revision` and publishes `budget.revised` (E-71). Posted or imported actuals publish `cost_actuals.updated` (E-70). Spec 03 reads both for earned value (R2), so spec 03 does not call spec 07.

## 6. Business rules and validations

| ID | Rule | Test hint |
| --- | --- | --- |
| R-1 | Current budget = original budget + sum of approved budget revisions. Pending revisions never change the current budget | Approve a revision; current budget changes; a pending one does not |
| R-2 | Committed cost = original commitment value + approved changes, excluding recoverable VAT. Pending changes are shown separately as "pending commitment" | Pending VO raises pending, not committed |
| R-3 | Uncommitted budget = current budget − committed cost. It can be negative and is then flagged as an over-commitment | Commit above budget shows a red flag and requires `budget:override` with a reason |
| R-4 | Actual cost = costs incurred in the period (certified accruals, goods received, payroll, plant, imported ERP actuals), excluding recoverable input VAT. Irrecoverable input VAT is included in cost | Recoverable 5% VAT is not in actuals; blocked input VAT is |
| R-5 | Open commitment = committed − actual posted against that commitment. Actual cannot exceed committed on a commitment without a variation or an override | Receipt beyond PO value requires PO change |
| R-6 | CTC default (`COMMITMENT_BASED`) = open commitments + max(0, uncommitted budget). A manual CTC replaces it only with a basis note and approval | Default CTC computed; manual one requires note |
| R-7 | EAC = actual + CTC. Variance at completion = current budget − EAC. Forecast margin = transaction price − EAC (contractor view only) | Golden vectors in 7.9 |
| R-8 | Every cost code has exactly one class. Direct and indirect totals must equal the total, and indirect costs are shown as a percentage of direct | Totals reconcile |
| R-9 | A locked period accepts no postings. A late transaction posts to the next open period and is flagged `LATE_POSTED` | Post into locked period is refused |
| R-10 | `actual_cost.source_ref` is unique per source type. An ERP import row that matches a native accrual by source ref replaces the accrual. No double counting | Import twice gives one actual |
| R-11 | Revenue is VAT-exclusive. VAT collected is never revenue and never in transaction price | Revenue equals invoice taxable amount |
| R-12 | Tax invoice numbers are sequential and gap-free per legal entity and year. A number is consumed only on Issued | Cancel a draft; no number is lost |
| R-13 | A tax invoice cannot be Issued unless all particulars required by the rule pack are present (see 7.2) and the recipient TRN is valid when the recipient is a registrant | Missing recipient TRN blocks issue (simplified invoice rules apply when allowed) |
| R-14 | A tax credit note must reference an issued invoice and cannot exceed the invoice's remaining credit-able value | Over-credit is refused |
| R-15 | Date of supply and issue date are both stored. If they differ, both are printed | Invoice shows supply date when different |
| R-16 | Issue deadline = date of supply + 14 days unless a rule-pack exception applies. A breach raises an alert and is reported on the VAT dashboard | Day-15 issue raises a breach flag |
| R-17 | Every vendor invoice must pass the TRN check before approval for payment. An override needs `trn:override`, a reason, and a second approver | Override without reason fails |
| R-18 | A TRN is a 15-digit numeric string. Format check only proves format. Status comes from verification evidence | Letters or 14 digits rejected |
| R-19 | Reverse charge entries create equal output and input VAT lines when input is fully recoverable. When partly recoverable, only the recoverable share creates input VAT **[TAX REVIEW]** | Equal lines on full recovery |
| R-20 | Every foreign-currency transaction stores the original amount, currency, rate, rate source and AED amount. Rate is read from the rate table, never typed into code | Missing rate blocks save |
| R-21 | Realised FX = settlement AED − booking AED. Unrealised FX = closing-rate AED − carrying AED, reversed at the start of next period | Golden vectors in 7.9 |
| R-22 | A PDC has a maturity date. A post-dated cheque cannot be marked Deposited before its cheque date without `pdc:early_deposit` and a reason | Early deposit blocked |
| R-23 | PDC expected clearing date = the first banking day on or after maturity, plus the bank clearance lag counted in banking days. Weekend and holidays come from the calendar rule pack | Friday maturity shifts per calendar |
| R-24 | A journal batch must balance per currency and per AED. Unbalanced batches cannot be approved | Off by 1 minor unit fails |
| R-25 | Re-exporting a batch with the same idempotency key never creates duplicates in the ERP. A changed batch needs a new version | Retry twice gives one ERP document |
| R-26 | All financial approvals carry a signature (U-14) and cannot be approved by the creator | Self-approval blocked |
| R-27 | Rule-pack values (VAT rate, thresholds, deadlines) are read with an effective date. Each calculation stores the rule-pack version | Re-run old IPC reproduces old VAT |
| R-28 | Retention treatment for VAT must be chosen by the tenant in finance set-up (`ON_CERTIFICATION` or `ON_RELEASE`). No default is applied silently **[TAX REVIEW]** | First IPC invoice blocked until chosen |
| R-29 | Cost visibility: users without `margin:view` never receive rates, margin or EAC in UI, export, API or AI context | Masked response fields |
| R-30 | Cross-module: an IPC cannot be certified for payment if the payee subcontractor's trade licence has expired or TRN status is `INVALID` (principle 9) | Warning and block per tenant policy |
| R-31 | **Rejection path rule.** After an issued invoice is rejected by the ASP or the authority, the system chooses the path by what failed. If the fault is only in format or transmission and no Art. 59 particular, amount or party changes, the same invoice number is re-sent with a corrected payload (path A). If any particular, amount, party or date must change, or the invoice was already delivered or accepted, the invoice is fully credited and a new invoice with a new number is issued (path B). Draft is never re-entered by a numbered invoice. The e-invoicing Guidelines read on 2026-12-07 describe adjustments by credit note or additional invoice for provisional amounts but have no rule on resubmission after rejection, so path A is **UNVERIFIED. [TAX REVIEW]** and the tenant can force path B (`einvoice.correction.mode`) | Format-only rejection keeps the number; amount fix produces credit note plus new number |
| R-32 | **Cost code ownership.** Spec 07 owns `cost_code`. A `wbs_node.cost_code_id` (spec 01) must reference an existing `cost_code` of the same project, and a cost code that is referenced by a WBS node, budget line, commitment or actual cannot be deleted | Delete of a referenced cost code is refused; a WBS node with a foreign cost code is rejected |
| R-33 | **Money fields.** Every money column is named `<name>_minor` and has a `currency` column. A foreign-currency row also has `aed_amount_minor` and `fx_rate`. No money column carries a unit suffix other than `_minor` | A schema test lists every money column and finds the pair and no other unit suffix |
| R-34 | **Payments are recorded only here.** A receipt or payment exists only as a `payment` row. IPCs, subcontract payment certificates, instalments and POs change to Paid or closed only by consuming `payment.recorded` (E-65), which is published once per `payment` id | Recording the same bank advice twice produces one payment and one E-65 |

## 7. UAE regulatory rules

All rules below are rule-pack candidates (ADR-0006) unless stated. **Date verified: 2026-12-07** for every row marked verified. Official-text copies on mof.gov.ae are marked by the Ministry as unofficial translations, so the Arabic gazette text governs.

### 7.1 VAT: rate, date of supply, invoice timing

| # | Jurisdiction | Rule | Parameters | Official source | Verified | Rule pack |
| --- | --- | --- | --- | --- | --- | --- |
| V-1 | Federal | Standard VAT rate | 5% on any supply or import | Federal Decree-Law No. 8 of 2017, Art. 3: <https://mof.gov.ae/wp-content/uploads/2025/12/Federal-Decree-Law-No.-8-of-2017-and-amendments-en-3.12.25.pdf> | Yes | `vat.rate.standard` |
| V-2 | Federal | Date of supply for goods and services | Earliest of the dates in Art. 25 (completion of services, payment received, tax invoice issued, goods transferred, installation completed, and others) | Decree-Law 8/2017, Art. 25 (same URL) | Yes | `vat.supply.general` |
| V-3 | Federal | Date of supply for contracts with periodic payments or consecutive invoices (the normal construction IPC case) | Earliest of: (a) issue of any tax invoice, (b) payment due date stated on the tax invoice, (c) receipt of payment, (d) one year after the goods or services were provided. Art. 26 as amended by Federal Decree-Law No. 18 of 2022 | Decree-Law 8/2017, Art. 26 (same URL) | Yes. **[TAX REVIEW]** whether a given contract falls under Art. 25(6) completion or Art. 26 periodic payments | `vat.supply.periodic` |
| V-4 | Federal | Tax to the extent of payment or invoice | Where tax is due because of a payment or tax invoice, it is due to the extent of the payment made or amount stated on the invoice; the remainder follows the Decree-Law | Executive Regulation (Cabinet Decision No. 52 of 2017), Art. 19: <https://mof.gov.ae/wp-content/uploads/2026/10/Cabinet-Decision-No.-52-of-2017-of-the-Executive-Regulation-of-Federal-Decree-Law-No-8-of-2017-and-its-amendments_En.pdf> | Yes | `vat.supply.extent` |
| V-5 | Federal | Time limit to issue a tax invoice | Within 14 days of the date of supply under Art. 25 or 26. Exceptions for summary invoices (within 14 days of month end) and other cases the FTA specifies | Decree-Law 8/2017, Art. 67(1); Executive Regulation Art. 59(13) | Yes | `vat.invoice.issue_days = 14` |
| V-6 | Federal | **Retention**: date of supply of retained amounts | The Decree-Law and Executive Regulation texts read on 2026-12-07 contain no retention-specific provision. A secondary source (BDO, 2018, summarising FTA guide VATGRE1) says the supply date of retention is the earlier of payment, invoice, or 12 months after completion or sign-off. The FTA guide itself was not opened | None official verified | **UNVERIFIED. [TAX REVIEW]** | `vat.retention.mode` (tenant choice, R-28) |
| V-7 | Federal | Tax credit note | Contents and conditions per Art. 60 | Executive Regulation Art. 60 (V-4 URL) | Yes (existence and structure). Content list to be copied into the rule pack by a reviewer | `vat.creditnote.particulars` |

### 7.2 VAT: tax invoice particulars (Executive Regulation Art. 59, as amended by Cabinet Decisions No. 100 of 2024 and No. 100 of 2025)

Source for all rows: Executive Regulation Art. 59 (V-4 URL). Verified 2026-12-07. Rule pack key `vat.invoice.particulars`.

| Particular | Full tax invoice | Simplified tax invoice |
| --- | --- | --- |
| Words "Tax Invoice" clearly displayed | Required | Required |
| Supplier name, address, TRN | Required | Required |
| Recipient name, address, TRN (where a registrant) | Required | Not required |
| Sequential or unique invoice number | Required | Not listed |
| Date of issue | Required | Required |
| Date of supply, if different from issue date | Required | Not listed |
| Description of goods or services | Required | Required |
| Unit price, quantity or volume, tax rate and amount payable in AED per line | Required | Not listed |
| Discount amount | Required | Not listed |
| Gross amount payable in AED | Required | Total consideration and tax amount in AED |
| Tax amount in AED, with exchange rate if converted from another currency | Required | Tax amount in AED |
| Reverse-charge statement and legal reference (when the recipient accounts for tax) | Required when it applies | Not applicable |

Further verified constraints (Art. 59): a simplified invoice is allowed only when the recipient is not a registrant, or is a registrant and the consideration does not exceed **AED 10,000**, and never where reverse charge applies (59(5)); electronic issue requires secure storage and guaranteed authenticity of origin and integrity of content (59(8)); a recipient may raise the invoice for the supplier only with a written agreement, the words "Tax Invoice raised by buyer", and the same particulars (59(9)-(10)); a summary invoice may replace separate invoices for several supplies to the same person (59(6)). Construction IPCs will normally need the **full** tax invoice because the recipient is a registrant and values exceed AED 10,000.

### 7.3 VAT: reverse charge, TRN, e-invoicing

| # | Jurisdiction | Rule | Parameters | Official source | Verified | Rule pack |
| --- | --- | --- | --- | --- | --- | --- |
| V-8 | Federal | Reverse charge on import of goods or services | A taxable person importing "concerned goods or services" for business is treated as making a taxable supply to itself, accounts for the due tax, and issues no tax invoice to itself | Decree-Law 8/2017, Art. 48(1) (V-1 URL) | Yes | `vat.rcm.enabled` |
| V-9 | Federal | Conditions for reverse charge on imported goods | Registered at import; sufficient details for the FTA to verify; own customs registration number given for that import; cooperation with FTA rules. Otherwise tax is accounted under Art. 50 of the Regulation | Executive Regulation Art. 48(1)-(2) (V-4 URL) | Yes | `vat.rcm.goods.conditions` |
| V-10 | Federal | Reverse charge on services from non-resident suppliers | Where the supply has a place of supply in the UAE, the recipient resides in the UAE, and the supplier is non-resident and does not charge tax, it is treated as a concerned supply. Tax at the rate that would apply domestically, declared in the return of the period containing the date of supply. Keep supplier invoice and, for goods, the customs statement | Executive Regulation Art. 48(3)-(5) (V-4 URL) | Yes. **[TAX REVIEW]** place-of-supply classification (Art. 20 onwards) | `vat.rcm.services` |
| V-11 | Federal | TRN format | 15 digits, as the FTA verification tool takes. Source is secondary (several vendor guides) | Not found in the Decree-Law or Regulation texts read | **UNVERIFIED** (format) | `tax.trn.format` |
| V-12 | Federal | Official TRN verification | The FTA website (tax.gov.ae) carries a TRN verification function (page elements observed 2026-12-07). Search results describe it as free and behind a captcha. **No official API or bulk service was found.** Do not scrape it. Use manual verification with stored evidence, and keep a pluggable `TrnVerifier` interface for an official service if the FTA publishes one | <https://tax.gov.ae/en/default.aspx> (observed) | Partly. API availability **UNVERIFIED** | `tax.trn.verify.mode` |
| V-13 | Federal | E-invoicing legal basis | Ministerial Decision No. 243 of 2025 (scope and obligations) and No. 244 of 2025 (implementation timelines). Mandatory for any person conducting business in the UAE for every business transaction, regardless of VAT registration, unless excluded. In scope: B2B, B2G, G2B, G2G. Out of scope: B2C and transactions with non-business natural persons | UAE Electronic Invoicing Guidelines V 1.1, 01 June 2026, sections 6 and 8: <https://mof.gov.ae/wp-content/uploads/2026/02/UAE-Electronic-Invoicing-Guidelines_V-1.0-23Feb2026.pdf> | Yes | `einvoice.scope` |
| V-14 | Federal | E-invoicing model | "5 corner" model: supplier (corner 1), supplier's ASP (2), buyer's ASP (3), buyer (4), FTA (5). Peppol interoperability and the PINT-AE billing specification. Exactly one ASP per person for sending and receiving | Same Guidelines, sections 5 and 6.1 | Yes | `einvoice.model` |
| V-15 | Federal | E-invoicing timeline | Voluntary pilot from 1 July 2026. Persons with annual revenue at or above AED 50 million: appoint an ASP by 31 July 2026 per the Guidelines, **replaced by 30 October 2026**, implement by **1 January 2027**. The change is made by Ministerial Decision No. (66) of 2026, which replaces Art. 5(1)(a) of Ministerial Decision No. 244 of 2025 and states the test as revenue "equal to or exceeds AED 50,000,000" (the MoF announcement of 10 May 2026 names only Decision 244 as the decision amended and words the test as "exceeds"; the decision text governs). Persons below AED 50 million: appoint by 31 March 2027, implement by **1 July 2027** (from the Guidelines table only; not in the MoF announcement or Decision 66). Government entities: implement by 1 October 2027 (Guidelines). A 24-month grace period for transactions between members of the same VAT group starts on 1 January 2027 (Guidelines) | Decision 66 text: <https://mof.gov.ae/wp-content/uploads/2026/05/Ministerial-Resolution-No.-66-of-2026-Amending-Certain-Provisions-of-Ministerial-Resolution-No.-244-of-2025-Regarding-the-Implementation-of-the-Electronic-Invoicing-System-En-20260514.pdf>; MoF announcement: <https://mof.gov.ae/en/news/ministry-of-finance-announces-targeted-amendments-to-einvoicing-system-decisions/>; Guidelines V 1.1 section 8.3 (V-13 URL) | Yes: 30 October 2026 and 1 January 2027 (Decision 66 text, opened 2026-12-07; the copy shows a blank signature date and Gazette publication was not checked). Yes, from the Guidelines only: the below-AED-50-million cohort, government and VAT-group grace dates. Consolidated Decision 244 was not opened. Which period's revenue defines the AED 50 million test is **UNVERIFIED** | `einvoice.timeline` |
| V-16 | Federal | Record keeping period for tax records | Guidelines point to Cabinet Decision No. 74 of 2023, Art. 3. The period was not read | Guidelines footnote 3 | **UNVERIFIED** | `tax.records.retention_years` |
| V-17 | Federal | Exchange rate for converting foreign-currency tax invoices | Art. 59(1)(k) requires the rate applied to be shown. The Central Bank of the UAE publishes monthly "Exchange Rates against UAE Dirham for VAT related obligations". Whether use of that table is mandatory was not verified | CBUAE: <https://centralbank.ae/media/s1hdr5ms/fx_sep26_en.pdf> (September 2026 table) | Table exists (Yes). Mandatory use **UNVERIFIED. [TAX REVIEW]** | `fx.rate.vat_source` |

### 7.4 Corporate tax

| # | Jurisdiction | Rule | Parameters | Official source | Verified | Rule pack |
| --- | --- | --- | --- | --- | --- | --- |
| C-1 | Federal | Rate and threshold | 0% on taxable income up to AED 375,000, 9% on taxable income above AED 375,000. Art. 3 of Federal Decree-Law No. 47 of 2022 leaves the amount to a Cabinet decision, and Cabinet Decision No. 116 of 2022 sets it | Decree-Law 47/2022 (consolidated, v13.1.26): <https://mof.gov.ae/wp-content/uploads/2026/01/Federal-Decree-Law-No.-47-of-2022-and-its-amendments-en-v13.1.26.pdf>; Cabinet Decision 116/2022: <https://mof.gov.ae/wp-content/uploads/2023/04/Cabinet-Decision-No-116-of-2022-on-the-annual-Taxable-Income-subject-to-Corporate-Tax.pdf> | Yes | `ct.rate.standard`, `ct.threshold.zero_band` |
| C-2 | Federal | Entertainment expenditure | 50% of entertainment, amusement and recreation expenditure is deductible, subject to Art. 28 (so 50% is disallowed). Applies to customers, shareholders, suppliers and business partners: meals, accommodation, transportation, admission fees, related facilities and equipment, and anything else the Minister specifies | Decree-Law 47/2022, Art. 32 (C-1 URL) | Yes. **[TAX REVIEW]** treatment of staff-only events | `ct.entertainment.deductible_pct = 50` |
| C-3 | Federal | Non-deductible expenditure | No deduction for: donations to non-qualifying entities; **fines and penalties other than amounts awarded as compensation for damages or breach of contract**; bribes; owner distributions; withdrawals by natural persons; corporate tax; **input VAT that is recoverable**; foreign income tax; others the Cabinet specifies | Decree-Law 47/2022, Art. 33 (C-1 URL) | Yes. **[TAX REVIEW]** classification of authority fines versus contractual damages and liquidated damages | `ct.nondeductible.categories` |
| C-4 | Federal | Arm's length principle and related parties | Transactions with related parties and connected persons must meet the arm's length principle | Decree-Law 47/2022, Art. 34-36 (C-1 URL). Detailed conditions in Art. 36 not read | Principle: Yes. Details **UNVERIFIED** | `ct.tp.arms_length` |
| C-5 | Federal | Transfer pricing documentation thresholds | Master file and local file are required where the taxable person's revenue in the relevant tax period is at least **AED 200 million**, or it belongs to a multinational group with consolidated revenue of at least **AED 3.15 billion** (Ministerial Decision No. 97 of 2023) | MoF news: <https://mof.gov.ae/en/news/ministry-of-finance-issues-decision-on-transfer-pricing-documentation-requirements-for-corporate-tax-purposes/> | Yes (thresholds, from the MoF release). Decision text not opened | `ct.tp.doc.revenue_threshold`, `ct.tp.doc.group_threshold` |
| C-6 | Federal | Transfer pricing file deadline | A secondary source says files must be produced within 30 days of an FTA request. Not on the MoF page | Not official | **UNVERIFIED** | `ct.tp.doc.production_days` |
| C-7 | Federal | Small business relief | Art. 21 of the Decree-Law lets a resident person elect relief where revenue does not exceed a threshold set by the Minister. Ministerial Decision No. 73 of 2023, Art. 2: revenue threshold **AED 3,000,000 for each tax period** (relevant and previous periods); applies to tax periods starting on or after 1 June 2023 and continues only for subsequent tax periods that **end on or before 31 December 2026**; relief cannot be elected if revenue in any relevant or previous tax period exceeded the threshold; Art. 3: not available to a constituent company of a multinational enterprises group or a qualifying free zone person. **Sunset:** for a tax period ending after 31 December 2026 the relief does not apply under this decision, and no extension was found. Product behaviour: the rule pack carries `effective_to = 2026-12-31`; for later periods the election option is hidden, the disallowed-expense and profit schedules compute normally, and the tenant sees a banner "Small business relief is not available for tax periods ending after 31 December 2026 unless a new decision is published" | Ministerial Decision No. 73 of 2023: <https://mof.gov.ae/wp-content/uploads/2023/04/Ministerial-Decision-No.-73-of-2023-on-Small-Business-Relief-for-the-Purposes-of-Federal-Decree-Law-No.-47-of-2022.pdf>; Decree-Law 47/2022 Art. 21 (C-1 URL) | Yes (decision text opened 2026-12-07). Whether a later decision extends it was not checked beyond one search **[TAX REVIEW]** | `ct.sbr.threshold`, `ct.sbr.effective_to` |
| C-8 | Federal | Free-zone qualifying income (0%), tax groups, Pillar Two top-up tax | Not modelled. Tenants in free zones need a rule-pack extension | Decree-Law 47/2022 Art. 3(2) (C-1 URL) | Out of scope. **[TAX REVIEW]** | N/A |

### 7.5 Currency and accounting standards

| # | Jurisdiction | Rule | Parameters | Official source | Verified | Rule pack |
| --- | --- | --- | --- | --- | --- | --- |
| F-1 | Federal | AED to USD peg | 3.6725 AED per USD. The CBUAE September 2026 VAT exchange-rate table lists USD at 3.6725 for 1, 2 and 3 September 2026. Secondary sources say the peg has applied since November 1997 | <https://centralbank.ae/media/s1hdr5ms/fx_sep26_en.pdf> | Yes for the published rate. A binding statement of peg policy was not found, so keep it as dated data, never a constant | `fx.peg.usd_aed` |
| F-2 | International | IFRS 15 (revenue), IAS 21 (foreign currency), IAS 37 (onerous contracts) | Formulas in section 7.9 follow the standards' general model | IFRS Foundation text, not opened this session | **UNVERIFIED. [TAX REVIEW: auditor]** | `acct.ifrs15.method` |
| F-3 | Federal | SAR, EUR, GBP, CNY rates | Daily or monthly rates from the CBUAE table or the tenant's bank. Which source applies for non-VAT purposes is a tenant policy | CBUAE table (F-1 URL) | Partly | `fx.rate.sources` |

### 7.6 What stays in code versus data

Statutory values (5%, 14 days, AED 10,000, 50%, AED 375,000, 9%, e-invoicing dates, TP thresholds, peg) live in rule packs with effective dates. Contractual defaults (retention percentage, advance recovery, payment terms) are tenant data. The escrow retention key `escrow.retention_pct` is owned by spec 05, and spec 07 only reads it for retention accounting. Formulas live in code and are covered by golden-vector tests per rule-pack version (ADR-0006).

### 7.7 Items that need professional review before go-live

| Ref | Item | Reviewer |
| --- | --- | --- |
| TR-1 | Retention VAT treatment (V-6) and the tenant default | VAT adviser |
| TR-2 | Whether each contract type falls under Art. 25(6) or Art. 26 (V-3) | VAT adviser |
| TR-3 | VAT treatment of back-charges, liquidated damages, advance payments, and final account | VAT adviser |
| TR-4 | Reverse charge on imported services: place-of-supply classification and partial recovery | VAT adviser |
| TR-5 | Input VAT recoverability rules for mixed-use and developer entities (exempt supplies) | VAT adviser |
| TR-6 | Whether the CBUAE VAT table is mandatory for VAT conversions (V-17) | VAT adviser |
| TR-7 | Fines versus contractual damages and LDs for corporate tax (C-3) | CT adviser |
| TR-8 | Treatment of staff entertainment and mixed-purpose events (C-2) | CT adviser |
| TR-9 | Transfer-pricing documentation scope, deadlines and penalties (C-5, C-6) | TP adviser |
| TR-10 | Small business relief sunset on 31 December 2026 and any later decision (C-7) | CT adviser |
| TR-11 | IFRS 15 method per contract, uninstalled materials, variable consideration, financing component (7.9) | Auditor |
| TR-12 | FX translation and revaluation policy (7.9) | Auditor |
| TR-13 | Retention period for tax records (V-16) | Tax adviser |

### 7.8 Project-centric cost structure

Direct costs are costs traced to the project's physical output: labour, material, plant, subcontractors. Indirect costs are project-level costs not traced to a single element: site preliminaries, site and head-office staff allocated to the project, insurance, financing. Every cost code has one class (R-8). Head-office overhead outside the project is allocated by a tenant-defined rule and is shown separately so project margin is not distorted.

Each cost code shows five numbers for any cut-off date:

| Measure | Definition |
| --- | --- |
| **Budget (B)** | Current budget (R-1) |
| **Committed (C)** | Subcontracts, POs and approved VOs, excluding recoverable VAT (R-2) |
| **Actual (A)** | Cost incurred to date (R-4) |
| **Cost to complete (CTC)** | R-6 |
| **EAC and variance** | EAC = A + CTC; variance = B − EAC (R-7) |

### 7.9 Formulas and golden vectors

**Committed-cost example (one cost code).** B = 1,000,000. Subcontract C = 700,000. Approved VO = +50,000. Pending VO = +30,000. Actual against subcontract A = 420,000.

- Committed = 700,000 + 50,000 = **750,000**; pending commitment = 30,000
- Uncommitted budget = 1,000,000 − 750,000 = **250,000**
- Open commitment = 750,000 − 420,000 = **330,000**
- CTC (default) = 330,000 + 250,000 = **580,000**
- EAC = 420,000 + 580,000 = **1,000,000**; variance at completion = **0**

**IFRS 15 input method (cost-to-cost)** **[TAX REVIEW: auditor]**.

- Transaction price (TP) = original contract price + approved variations + constrained variable consideration. Excludes VAT (R-11). Significant financing component is ignored when the gap between performance and payment is one year or less (practical expedient, IFRS 15 para. 63).
- Progress `p = cost_incurred_to_date_eligible / EAC`, capped at 100%. Eligible cost excludes wasted materials and, per IFRS 15 B19, uninstalled materials are included only at cost with no margin (see below).
- Cumulative revenue `Rc = p × TP`. Revenue this period `Rp = Rc − Rc_prior`.
- Uninstalled materials adjustment: if material cost `U` is incurred but not yet installed and is not distinct, then `p = (cost_incurred − U) / (EAC − U)` and `Rc = p × (TP − U_rev) + U`, where `U_rev` is the amount of TP linked to those materials at cost. Zero margin on `U`.
- Expected loss: if `EAC > TP`, the whole loss `(EAC − TP)` is recognised immediately (IAS 37). Provision = total expected loss − loss already recognised through progress.

**IFRS 15 output method.** `p = surveyed value of work completed / total contract value` (certified quantities × BOQ rates, or milestones). Rc = p × TP. Where the output method is used, the engine reads certified IPC measured work (spec 05). It must not use total IPC value, because MOS, advance and VO adjustments are not progress.

**WIP and over/under billing** (cumulative, VAT-exclusive).

- Billings to date `Bc` = cumulative certified gross value invoiced (before retention deduction), excluding VAT.
- If `Rc > Bc`: **contract asset (under-billing)** = `Rc − Bc`. If `Bc > Rc`: **contract liability (over-billing)** = `Bc − Rc`.
- Retention receivable is shown separately: retention held = cumulative retention deducted − retention released. Whether retention is a contract asset or a receivable depends on whether the right to payment is unconditional **[TAX REVIEW: auditor]**.
- Advance payment received is a contract liability until recovered: balance = advance received − advance recovered (pro-rata through IPCs).
- Gross margin to date = `Rc − cost_incurred_to_date`. Forecast margin = TP − EAC.

WIP schedule columns: contract, original price, approved variations, TP, EAC, cost to date, `p`, revenue to date, billed to date, over/under billing, retention held, advance balance, margin to date, forecast margin, expected loss provision.

**Golden vector (input method).** TP = 10,000,000. EAC = 8,000,000. Cost to date = 4,000,000 (no uninstalled materials). Prior cumulative revenue = 3,000,000. Billed to date = 5,400,000 excl. VAT.

- p = 4,000,000 / 8,000,000 = **50%**; Rc = **5,000,000**; Rp = 5,000,000 − 3,000,000 = **2,000,000**
- Bc = 5,400,000 > Rc, so **over-billing (contract liability) = 400,000**
- Margin to date = 5,000,000 − 4,000,000 = **1,000,000**; forecast margin = 10,000,000 − 8,000,000 = **2,000,000**

**Golden vector (loss).** TP = 10,000,000, EAC = 10,600,000, cost to date = 5,300,000, so p = 50% and Rc = 5,000,000. Loss through progress = 5,000,000 − 5,300,000 = −300,000. Total expected loss = 600,000. Provision = 600,000 − 300,000 = **300,000**.

**FX (IAS 21)** **[TAX REVIEW: auditor]**.

- Booking: AED = foreign amount × booking rate.
- Realised gain or loss on settlement: for a receivable, `foreign × (settlement rate − booking rate)`; for a payable, `foreign × (booking rate − settlement rate)`.
- Unrealised at period end on open monetary items: `foreign × (closing rate − carrying rate)` (sign by asset or liability), reversed on day 1 of next period.
- AED-USD items: with the peg at 3.6725 the differences are zero, but the engine still runs because EUR, GBP and CNY are not pegged.

**Golden vector (FX).** EUR 100,000 payable booked at 4.00 (AED 400,000). Closing rate 4.05, so unrealised loss = 100,000 × (4.05 − 4.00) = **AED 5,000**. Settled at 4.10: realised loss vs booking = 100,000 × (4.10 − 4.00) = **AED 10,000** (the 5,000 unrealised is reversed, so the period charge on settlement is 5,000).

**VAT on an IPC (illustrative).** Certified gross value (net of VAT) 1,000,000; advance recovery 100,000; retention 10% of 1,000,000 = 100,000; back-charge 20,000 (treatment **[TAX REVIEW]**).

- Under `ON_CERTIFICATION` (R-28): the invoice states the full certified value of 1,000,000 and VAT = 5% × 1,000,000 = 50,000, with retention and recoveries shown as payment deductions, not as reductions of the taxable value.
- Under `ON_RELEASE`: the retained 100,000 is excluded from this invoice (taxable value 900,000, VAT 45,000) and invoiced on release with its own date of supply.
- Advance recovery and back-charges: each is stored as a separately tagged line so the adviser can set whether it reduces the taxable value. The numbers above are illustrative, not a ruling.
- Rounding: VAT per line to 2 decimals, invoice VAT is the sum of lines. Rounding rule for amounts under one fils is referred to in Decree-Law Art. 68 and the Regulation. Exact rule **UNVERIFIED** (not read). Golden vectors must be signed off by the tax adviser.

**Corporate tax (indicative).** Taxable income TI = accounting profit + disallowed additions − allowed deductions. Disallowed additions include 50% of entertainment (C-2), non-deductible items (C-3), and recoverable input VAT booked to cost (should be zero). Tax = 9% × max(0, TI − 375,000) for a standard taxable person (C-1). Project-level tags feed a schedule; the company return is computed outside this product.

**PDC maturity forecast.** `expected_clearing = add_banking_days(next_banking_day(maturity_date), bank_clearing_lag_days)`, using the bank's calendar from the rule pack. A PDC of status `Held` is forecast as inflow on `expected_clearing`; `Issued` as outflow. Bounce probability can be applied per counterparty as a tenant setting; default 0.

## 8. Screens and user journeys

| # | Journey | Party | Steps | Screens |
| --- | --- | --- | --- | --- |
| J-1 | Issue a tax invoice from a certified IPC | Contractor Accountant, Finance Manager | IPC certified (spec 05) → draft invoice appears in My Work → accountant checks lines, retention and advance treatment, recipient TRN → submits → finance manager approves with signature → number assigned → PDF (EN and AR) and e-invoice sent → status tracked | Invoice workbench, invoice preview (bilingual), approval dialog |
| J-2 | Record a subcontractor's payment application with VAT invoice | Main contractor QS and Accountant | Application received outside the product → entered with invoice and TRN → TRN check → certification → accrual → payment or PDC | Application entry, invoice upload, status timeline |
| J-3 | Cost review | Cost Controller | Pick project and cut-off → table of budget, committed, actual, CTC, EAC by cost code → drill to commitments and actuals → edit CTC with basis note → submit | Cost report, forecast editor, drill-through |
| J-4 | Month-end close | Accountant, Finance Manager | Run revenue and WIP → review exceptions → approve → export journal → ERP acknowledges → lock period | Close checklist, WIP schedule, journal batch preview |
| J-5 | Register and track a PDC | Treasury Officer | Create PDC (photo of cheque via camera) → link to invoice or certificate → system forecasts clearing → alerts → update status | PDC register, maturity calendar, cash-flow chart |
| J-6 | Prepare VAT period | Tax Officer | Open period → review output, input, reverse charge, adjustments → resolve exceptions (missing TRN, late invoices) → export worksheet → file in EmaraTax outside | VAT dashboard, exceptions list, worksheet |
| J-7 | Verify a TRN | Tax Officer, Accountant | Open party tax profile → open FTA verification in a new tab → upload result screenshot → set status and date → system schedules re-check | Party tax profile |
| J-8 | Developer payment view | Developer Finance Manager | Select contract → claim stage, due date, days late, holder → confirm payment approval (no amount, L-062) | Payment claim status |
| J-9 | Consultant certification view | Consultant QS | Claim status page shows period, stage and holder, no amount → confirm certification or return | Payment claim status (spec 05 section 5.0) |

**Mobile and field.** Finance is desk-first. Field needs: capture a PDC (camera with edge detection), capture a supplier invoice or delivery note from site, approve small items from the My Work inbox, view payment claim status on a phone. Offline: capture of PDC and invoice photos queues in R2 native apps and syncs later. Tax invoices are never issued offline.

## 9. Reports, dashboards and outputs

| Report | Audience | Contents | Filters | Format and language |
| --- | --- | --- | --- | --- |
| Cost control report | Contractor Cost Controller, Finance | Budget, committed, actual, CTC, EAC, variance by cost code and class (direct and indirect) | Project, period, cost class, location | PDF and Excel; EN and AR labels |
| Commitment register | Contractor, Developer (own) | Open and closed commitments, pending changes | Project, vendor, cost code | Excel |
| Forecast and variance trend | Finance | EAC movement by month, drivers | Project, version | PDF, Excel |
| WIP and over/under-billing schedule | Contractor Finance, auditors | Columns in 7.9 | Entity, project, period | PDF, Excel; EN primary, AR on request |
| IPC and payment tracker | Contractor (with amounts); client side and consultant (status, dates, days late only, L-062) | Certified, invoiced, retention, advance, due, paid, late days | Project, party, status | PDF, Excel |
| Tax invoice register | Tax Officer (of the issuing or receiving organisation, never for a contractor's claim invoice on the client side) | Numbers, dates, TRNs, VAT, e-invoice status, 14-day breaches | Entity, period, status | Excel; bilingual invoice PDF |
| VAT worksheet | Tax Officer | Output, input, RCM, adjustments by period and entity with drill to source. The official return layout (VAT201) was not verified, so the worksheet is labelled "supporting schedule" | Entity, tax period | Excel, PDF |
| TRN exceptions | Tax Officer | Invoices with invalid, unverified or expired TRNs | Entity, supplier | Excel |
| Reverse charge register | Tax Officer | Customs and service entries with evidence status | Entity, period | Excel |
| Disallowed expense schedule | CT adviser | Tagged items, treatment, amount, reason | Entity, financial year | Excel |
| Transfer pricing register and threshold monitor | TP adviser | Related-party transactions, rolling revenue against AED 200 million | Entity, year | Excel |
| FX exposure and revaluation | Treasury | Open foreign-currency items, realised, unrealised | Entity, currency, period | Excel |
| PDC register and maturity forecast | Treasury, Developer (own) | Held and issued, maturity buckets, bank clearing forecast, bounced | Project, bank, direction, date range | Excel, PDF; feeds U-24 |
| Journal batch and ERP reconciliation | Finance | Batch totals by currency, acknowledgements, failures | Entity, period, system | Excel |
| Finance dashboard | Role-based (U-10) | Cash position, margin trend, overdue IPCs, VAT breaches, upcoming PDCs | Project, entity | Interactive; PDF snapshot |

Official formats: the VAT return and corporate tax return are filed in the FTA portal. Tax invoices must meet Art. 59 (7.2) and, once e-invoicing applies, the PINT-AE data model (V-14). The e-invoice itself is an XML message created by the ASP path; the product's PDF is a human-readable copy.

## 10. Integrations

| System | Direction | Data | Format and protocol | Release |
| --- | --- | --- | --- | --- |
| **Customer ERP: generic** | Out | Journal batches, vendor and customer master references | CSV and JSON with canonical schema (R-24, R-25) | R2 |
| **SAP** (S/4HANA or ECC) | Out, and in (actuals, document ids) | Journal entries by company code, GL, cost centre, WBS | Journal posting via the customer's available interface (BAPI, IDoc or OData). **UNVERIFIED** which interface per version; confirm per customer | R4 |
| **Oracle Fusion** | Out, in | Journals, project costing | Journal import files (CSV templates) or REST. **UNVERIFIED** exact templates | R4 |
| **Microsoft Dynamics 365 Finance** | Out, in | General journal lines with dimensions | Data entities and data management package or OData. **UNVERIFIED** | R4 |
| **Odoo** | Out, in | Journal entries (account moves), analytic accounts | External API (JSON-RPC or XML-RPC). **UNVERIFIED** version coverage | R4 |
| **ERP actuals import** | In | Posted vendor invoices, payments, GL actuals by project and cost code | CSV and API. Dedup by source reference (R-10) | R2 |
| **Accredited Service Provider (ASP)** | Out, in | Tax invoice and credit note data (PINT-AE), delivery status, received supplier e-invoices | ASP API chosen per customer; Peppol PINT-AE (V-14). Product is not an ASP | R2 |
| **FTA TRN verification** | Manual (R2), API if published | TRN, status | Web tool, evidence upload. API **UNVERIFIED** (V-12) | R2 |
| **CBUAE exchange rates** | In | VAT rate tables; other currencies | File download (PDF in 2026). Manual import with approval, parser later | R2 |
| **Banks** | In | Cheque clearing and statements | Statement files (MT940 or CSV) | R4. **UNVERIFIED** bank formats |
| **Spec 05 modules** (`boq` and `contracts`) | In and out | Contract terms, IPC, subcontract and variation events in; invoice, payment and PDC status out | Internal events and two ports (see below). Event transport is the future ADR-0013 (reference only, not decided here) | R2 |
| **Spec 06 modules** (`workforce` and `supply-chain`) | In and out | GRN, payroll cost, plant cost, landed cost, customs and PO events in; match result, payment and invoice status out | Internal events. Customs entries carry the importer's customs registration number and value (§9.2) | R3 |
| **Spec 03** (planning) | Out | Budget and actuals for earned value | Events E-70 and E-71 | R2 |

**Canonical journal contract.** A batch is a header plus balanced lines. Each line carries account mapping key, debit or credit, currency, AED amount, project, cost code, WBS, party, tax code, source record id, and narrative. The export adapter translates it to the target ERP. The adapter sets an idempotency key (batch id and version). Acknowledgements are matched by key, and failures never silently drop lines. Account mapping is effective-dated and edited under approval. For landed cost, spec 06 computes the components and publishes `landed_cost.finalised` (E-57). Spec 07 owns the resulting journal, the account mapping and the VAT on imports.

### 10.1 Events consumed (IDs from `docs/product/INTEGRATION_MAP.md`)

Spec 07 has no solid dependency on specs 05 and 06. It reacts to these events and keeps its own copy of the fields it needs.

| Event | From | What spec 07 does | Release |
| --- | --- | --- | --- |
| `organisation.licence_status_changed` (E-05) | 01 | Payee check on certification and invoices (R-30) | R2 |
| `rule_pack.published` (E-06) | 01 | Invalidates cached VAT, corporate tax and FX rules. In-flight calculations keep the pack version they stored | R1 |
| `participant.status_changed` (E-07) | 01 | Stops new actions by suspended parties | R1 |
| `project.status_changed` (E-08) | 01 | Close check; a closed project is read-only (5.4) | R1 |
| `permit_fee.paid` (E-17) | 02 | Creates an `actual_cost` of source type `PERMIT_FEE`, with the `reimbursable` flag for re-billing | R4 |
| `milestone.certified` (E-22) | 03 | Milestone revenue method (7.9) | R1 (07 in R4) |
| `toc.accepted` (E-38) | 04 | Retention release invoice treatment (5.1) | R4 |
| `dlc.certified` (E-39) | 04 | Final retention invoice (5.1) | R4 |
| `closeout.readiness_changed` (E-40) | 04 | Final-account readiness flag | R4 |
| `contract.terms_published` (E-41) | 05 | `revenue_contract` price and retention treatment | R2 |
| `ipc.certified` (E-42) | 05 | Tax invoice draft with a 14-day clock from the date of supply (5.1); output-method revenue reads certified measured work only (7.9) | R2 |
| `spc.certified` (E-43) | 05 | Accrual `ACCRUAL_CERTIFIED`, expected vendor invoice, TRN check (5.2) | R2 |
| `vo.approved` (E-44) | 05 | Commitment change, contract modification, budget revision (R-2) | R2 |
| `eot.applied` (E-45) | 05 | Contract modification on the `revenue_contract` | R2 |
| `backcharge.applied` (E-46) | 05 | Reduces the taxable amount only where the commercial rule says so **[TAX REVIEW]** | R2 |
| `subcontract.changed` (E-47) | 05 | `commitment` from subcontracts | R2 |
| `escrow_drawdown.released` (E-49) | 05 | Receipt record and escrow link | R4 |
| `attendance_day.locked` (E-51) | 06 | Labour cost, aggregated, no worker names | R3 |
| `payroll_run.approved` (E-52) | 06 | `actual_cost` of source type `PAYROLL` and a journal | R3 |
| `po.status_changed` (E-53) | 06 | `commitment` from POs | R3 |
| `grn.accepted` (E-54) | 06 | `actual_cost` of source type `GRN`, accrual | R3 |
| `customs_entry.cleared` (E-56) | 06 | `reverse_charge_entry` and import VAT, landed cost (BP-12.2.1b) | R3 |
| `landed_cost.finalised` (E-57) | 06 | Cost valuation and journal | R3 |
| `vendor.status_changed` (E-58) | 06 | Vendor invoice handling (5.2) | R3 |
| `plant_cost.accrued` (E-60) | 06 | `actual_cost` of source type `PLANT` | R3 |
| `three_way_match.evaluated` (E-63) | 06 | Sets `Matched` or `Exception` on the `vendor_invoice` (5.2) | R3 |

### 10.2 Events published and ports

| Event or port | Consumers | Release |
| --- | --- | --- |
| `tax_invoice.status_changed` (E-64) | 05 (IPC due basis "invoice receipt" and a read-only invoice status link) | R2 |
| `payment.recorded` (E-65) | 05 (IPC to Paid, pay-when-paid release, buyer instalment paid in R4, cash-flow actuals), 06 (PO close) | R2 |
| `pdc.status_changed` (E-66) | 05 (maturities override payment-lag assumptions in the cash-flow forecast, U-24) | R2 |
| `vendor_invoice.received` (E-67) | 06 (starts the three-way match), 05 (links the invoice to the certificate) | R3 (R2 for subcontract invoices) |
| `vendor_invoice.matched` (E-68) | 06 (PO closes after invoice match, GRN match status mirror) | R3 |
| `party_tax.status_changed` (E-69) | 05 (certification warn or block), 06 (vendor master) | R2 |
| `cost_actuals.updated` (E-70) | 03 (earned-value actual cost), 05 (cash-flow actuals) | R2 |
| `budget.revised` (E-71) | 03 (budget at completion and planned value) | R2 |
| Port `PartyTax.status(organisationId)` (P-07) | 05, 06 | R2 |
| Port `InvoiceAndPdc.get(recordRef)` (P-08) | 05 | R2 |

## 11. AI assistance opportunities

AI (ADR-0008) suggests; humans approve every financial and tax decision.

| Opportunity | Help | Data this module must keep now |
| --- | --- | --- |
| Invoice and certificate reading | Extract supplier, TRN, number, dates, lines and VAT from scanned supplier invoices and check the Art. 59 particulars | Original files with page and region provenance (ADR-0007); extracted fields stored with source region |
| TRN and particulars check | Flag likely invalid TRNs and missing particulars before issue | Verification results with dates; rule-pack version used |
| VAT classification suggestions | Suggest recoverability and place of supply, citing rule-pack entries | Reviewer decisions and reasons as labelled outcomes |
| Cost-to-complete suggestions | Propose CTC from open commitments, progress and productivity | Monthly snapshots of budget, commitment, actual, CTC, progress (never overwritten) |
| Variance narratives | Draft bilingual commentary for WIP and cost reports | Reason codes on revisions and forecasts |
| Cash-flow forecast | Predict payment delays from certified date, payer history and PDC bounce history | IPC certification and payment dates, PDC events, bank clearance lags |
| Anomaly detection | Duplicate invoices, split invoices to stay under AED 10,000, round-sum entries, vendor bank changes | Full audit log and immutable invoice history |
| Natural-language questions (U-35) | "Which subcontractors have no valid TRN?", "What is the over-billing on Tower B?" | Masking rules (R-29) enforced in AI context. Margin and rates never leave the tenant without explicit opt-in (ADR-0005, ADR-0008) |

## 12. Acceptance criteria (R1 / next release)

Finance has no R1 scope (the template heading says "R1 / next release", so this section covers the **earliest release** of each capability). The criteria below are for R2 first, then R3 and R4 where a capability first appears there.

### 12.1 R2 criteria

#### AC-1 Tax invoice from certified IPC (BP-12.2.1a)

- Given an IPC with measured work 1,000,000, a contractor legal entity with a valid TRN, and a recipient registrant with a TRN, when the consultant has confirmed certification and the contractor records the certified figures, then a draft tax invoice exists within 1 minute with all Art. 59(1) particulars populated and the date-of-supply calculation inputs stored.
- Given the tenant has not chosen a retention VAT mode, when the accountant submits the first invoice for an IPC with retention, then submission is refused with the message "Choose retention VAT treatment in finance settings" (R-28).
- Given the date of supply is 1 March and the invoice is not issued by 15 March, then a breach flag appears on 16 March and Finance Manager and Tax Officer are notified (R-16).
- Given the date of supply differs from the issue date, then the printed invoice shows both dates (R-15).
- Given the invoice is issued, when anyone attempts to edit it, then the system refuses and offers a credit note instead.
- Given a draft is cancelled, when the next invoice is issued, then no number is skipped (R-12).

#### AC-2 Credit note (BP-12.2.1a)

- Given an issued invoice of 100,000 net, when a credit note of 120,000 net is created, then it is refused (R-14).
- Given a valid credit note of 20,000, then the invoice shows status `PartiallyCredited` with the remaining creditable value 80,000.
- Given further credit notes bring the cumulative credit to 100,000, then the status becomes `Credited` and no further credit note is accepted.

#### AC-3 Rule-pack reproducibility (BP-12.2.1)

- Given an IPC invoiced when the VAT rate rule was 5%, when a future rule-pack version changes the rate, then re-opening the old invoice shows 5% and the stored rule-pack version.

#### AC-4 TRN capture and check (BP-12.2.1c)

- Given a vendor invoice with a TRN of 14 digits, then it is rejected on format (R-18).
- Given a valid-format TRN with status `UNVERIFIED`, when the finance manager tries to approve the invoice for payment, then approval is blocked until a verification record (date, screenshot attachment, result) is added or an override with reason and second approver is recorded (R-17).
- Given a TRN verified more than 12 months ago (product default `tax.trn.recheck_months = 12`, tenant-configurable, not a regulatory value), then it shows `EXPIRED` and appears on the TRN exceptions report.

#### AC-5 Cost control for subcontracts (BP-12.1.1, BP-12.1.2)

- Given the committed-cost example in 7.9, when the commitments and actuals are loaded, then the report shows committed 750,000, pending 30,000, uncommitted 250,000, open commitment 330,000, CTC 580,000, EAC 1,000,000, variance 0 (R-2, R-3, R-6, R-7).
- Given a subcontract payment certificate that would take actual above committed, then it is blocked until a VO is approved or an override with reason is recorded (R-5).
- Given a user without `margin:view`, when they open the cost report or call the API, then EAC, CTC and rates are absent from the response (R-29).
- Given an ERP actuals import row with the same source ref as an existing accrual, then the actual is replaced, not added (R-10).

#### AC-6 PDC register (BP-12.3.2)

- Given a PDC with maturity Thursday 16 July and a bank clearing lag of 1 day, then expected clearing is Friday 17 July (R-23). With the lag 2 days and weekend Saturday-Sunday, then it is Monday 20 July (calendar from rule pack).
- Given a PDC of status Held with a cheque date in the future, when a user tries to mark it Deposited, then it is blocked without `pdc:early_deposit` and a reason (R-22).
- Given a PDC is marked Bounced, then the Finance Manager and commercial owner are notified immediately and the linked invoice shows an unpaid amount.
- Given PDCs issued to a subcontractor, then only the issuing organisation's permitted users see them, and no subcontractor has a user (L-061).
- Given held and issued PDCs, then the cash-flow forecast input lists inflows and outflows by expected clearing date.

#### AC-7 Journal export, generic (BP-17.3.1 consumer)

- Given approved events, when a batch is assembled, then it balances by currency and in AED; a 1 minor unit imbalance fails validation (R-24).
- Given the export fails after 3 lines were accepted by the ERP, when retried with the same idempotency key, then the ERP holds no duplicates (R-25).
- Given the creator of a batch, when they try to approve it, then it is refused (R-26).

#### AC-8 E-invoicing readiness (BP-12.2.1a)

- Given the tenant marks the legal entity as e-invoicing active with an ASP, when an invoice is issued, then the status becomes SentToASP and on ASP confirmation Delivered; ASP message id and payload hash are stored.
- Given the ASP rejects the message, then the invoice moves to Rejected with the reason visible, keeps its number, and a Tax Officer task is created. It never returns to Draft.
- Given a rejection caused only by a format fault, when the Tax Officer corrects the payload, then the same number is re-sent (R-31, path A). Given the rejection needs an amount or party change, then the invoice is fully credited and a new invoice with a new number is drafted (path B). With `einvoice.correction.mode` forced to path B, a format-only rejection also takes path B.
- Given e-invoicing is not yet active for the entity, then the invoice is delivered by email or portal and the e-invoice fields stay empty (no data is lost for later).

#### AC-9 Multi-currency capture (BP-12.3.1)

- Given a subcontract in EUR, when it is created without a rate in the table for the date, then save is blocked (R-20).
- Given the AED-USD rate table reads 3.6725, then a USD subcontract shows the AED value computed from the table, and changing the table creates a new effective-dated entry, not an overwrite.

### 12.2 R3 criteria

#### AC-10 Purchase-order commitments and reverse charge on imported goods (BP-12.1.2, BP-12.2.1b)

- Given an approved PO of 200,000, then committed cost increases by 200,000 net of recoverable VAT; a goods receipt creates actual and reduces open commitment.
- Given a customs entry with the importer's registration number and a goods value of 100,000, when the reverse charge rule conditions are met (V-9), then a reverse-charge entry is created with output and input VAT of 5,000 each for a fully recoverable taxpayer (R-19), and the customs statement is required as evidence before the entry can be Approved.
- Given conditions are not met, then the entry is flagged and routed to the Tax Officer instead of auto-posting.

### 12.3 R4 criteria

#### AC-11 IFRS 15 and WIP (BP-12.1.3)

- Given the input-method golden vector in 7.9, then the run produces p = 50%, cumulative revenue 5,000,000, period revenue 2,000,000, over-billing 400,000.
- Given the loss golden vector, then the provision is 300,000.
- Given uninstalled material of 300,000 in cost to date, then revenue on that material is recognised at cost with zero margin.
- Given the run is approved and period locked, then re-running requires reopening with a reason (R-9).

#### AC-12 Reverse charge on imported services (BP-12.2.1b)

- Given a foreign consultant's invoice of USD 10,000 with no VAT charged and a place of supply in the UAE, then the entry is created at AED 36,725 taxable value and AED 1,836.25 VAT at 5%, using the booking rate (**[TAX REVIEW]** classification).

#### AC-13 Corporate tax tagging (BP-12.2.2)

- Given a vendor invoice line of 10,000 tagged `ENTERTAINMENT_50`, then 5,000 appears as a disallowed addition (C-2).
- Given an authority fine of 3,000 tagged `NON_DEDUCTIBLE_FINE`, then 3,000 is disallowed (C-3); a contractual liquidated-damages payment tagged as damages appears under review, not as automatically disallowed.
- Given revenue in the legal entity of 190 million, then the TP monitor shows 95% of AED 200 million; at 200 million it creates a documentation task (C-5).

#### AC-14 FX (BP-12.3.1)

- Given the FX golden vector, then unrealised loss AED 5,000 at period end, reversed next period, and realised loss AED 10,000 on settlement.

#### AC-15 ERP connectors (BP-17.3.1 consumer)

- Given a SAP, Oracle Fusion, Dynamics 365 or Odoo test tenant, when a batch is exported, then the ERP returns document ids that appear on the batch and reconcile to line totals; mismatches create a reconciliation exception.

## 13. Open questions

### 13.1 Decision analysis: native general ledger versus posting to the customer's ERP

| Criterion | Option A: post to customer ERP (default through R3) | Option B: native GL (decision gate in R4) |
| --- | --- | --- |
| Fit with VISION | Matches the stated non-goal in R1-R3 | Contradicts it unless the owner reverses it |
| Customer reality | Mid and large UAE contractors and developers already run SAP, Oracle, Dynamics or Odoo and will not move their books | Small contractors and subcontractors often run Excel or a basic package and would benefit |
| Build and risk | Journal contract plus adapters; moderate | Chart of accounts, multi-ledger, multi-currency, period close, sub-ledgers, statutory statements, audit file formats; very large and regulated. A wrong ledger is an audit finding |
| Tax compliance | VAT ledger and CT tags still native; ERP is the book of record | Product would also be the book of record, increasing tax and audit exposure |
| Time to value | Fast. R2 can ship generic CSV | Slow; delays R4 outcomes |
| Adoption | Adapters reduce rip-and-replace objections | Competes with the customer's finance team |
| Reversibility | Journal staging is also the first layer of a GL | Hard to unwind once customers rely on it |

**Recommendation (leader to confirm):** Option A through R3. Build the staging journal and posting engine as a double-entry **sub-ledger** (balanced lines with account mapping), which is also the first layer of a GL. At the R4 gate decide on a native GL only if: (1) at least 3 pilot customers without an ERP ask for it; (2) a statutory-statement and audit-file requirement is defined with an auditor; (3) a regulated-accounting owner is hired or contracted. Otherwise stay at Option A and add more ERP connectors.

### 13.2 Why the release split differs from VISION

| Change from VISION (finance all in R4) | Reason |
| --- | --- |
| Tax invoices on certified IPCs move to **R2** | IPCs ship in R2 (spec 05). A certified IPC that cannot produce a compliant tax invoice (Art. 59) leaves the invoice in Excel and the product is not "the only tool" (L-016). The 14-day issue deadline (V-5) makes timing critical |
| E-invoicing hand-off in **R2** | The mandate starts 1 January 2027 for entities at or above AED 50 million and 1 July 2027 for others (V-15). Any contractor customer using IPC invoices after those dates needs e-invoice output. R2 must be scheduled with this in mind |
| TRN registry and vendor invoice capture in **R2** | Subcontractor payments start in R2; input VAT and invoice validity must be right from the first payment (R-17) |
| Subcontract commitments and cost report in **R2** | Cost control without commitments is just a ledger. Subcontracts are the main cost on most jobs |
| PDC register in **R2** | PDCs are how subcontractors and suppliers are paid in the UAE, and U-24 cash-flow forecasting (R2) needs them |
| Generic journal export in **R2** | Customers cannot adopt R2 if payments and accruals cannot reach their ERP |
| IFRS 15 and WIP in **R4** | Needs stable IPC and cost history and auditor sign-off. R2 captures the inputs (EAC, certified value, retention, advances) |
| Reverse charge on goods in **R3**, services in **R4** | Goods need customs data (R3). Services need place-of-supply analysis |
| Corporate tax tagging, TP in **R4** | Compliance outputs need a full year of data. Tags are captured from R2 |
| ERP vendor connectors in **R4** | Each connector is customer-specific; the generic contract in R2 supports early adopters |

### 13.3 Business questions for the owner

1. Which finance systems do pilot customers use (SAP, Oracle, Dynamics, Odoo, Excel, other)? This sets connector priority and whether the native-GL gate matters.
2. Are customers mostly above or below AED 50 million revenue? Entities at or above must implement e-invoicing from 1 January 2027, which is within weeks of this draft (today is 2026-12-07). Which ASPs do pilot customers use or prefer?
3. Does the product need its own ASP accreditation, or is integrating with customers' ASPs enough? Recommendation: integrate only.
4. Which tax adviser or audit firm will review the **[TAX REVIEW]** items, and who owns rule-pack verification (ADR-0006)?
5. Should the developer side (escrow, sales collections, VAT on sales of units and exempt supplies, partial input recovery) be covered in this spec or in spec 05 (§16)? This spec assumes spec 05 owns it and finance supplies payment and PDC data only.
6. Do customers want retention tracked as contract asset or receivable by default, and is VAT on retention invoiced at certification or release (V-6, R-28)?
7. Are joint-venture projects (U-26) needed before R4 for pilot customers?
8. Is the government-style progress report (L-025) expected to carry payment or cost data? If so, the finance dashboard needs a sharing rule that never reveals contractor margin.

### 13.4 Technical questions for the leader

1. Rule-pack engine: do VAT rules need decision tables for place of supply and partial recovery (ADR-0006 "Revisit when")?
2. Money type: integer minor units with a `Money` value object across API, DB and exports; confirm the decimal places for AED (2) and for foreign currencies with different minor units.
3. Gap-free numbering per legal entity under concurrency: use a numbering table with row lock inside the issue transaction. Confirm the approach and its performance with RLS (ADR-0005).
4. Immutable invoice storage: store the locked PDF and its hash through the documents module (ADR-0007), with legal hold interplay and the tax-record retention period (V-16, UNVERIFIED).
5. ~~Event contract with spec 05~~ **Closed.** The `ipc.certified` payload is fixed in integration map E-42 (amounts as `*_minor` with `currency`, VAT-relevant components, due basis, due date, rule-pack version). Remaining question: event transport and retry semantics belong to the future ADR-0013 and are referenced only.
6. Whether finance sits in its own bounded module (`finance`) with `tax` and `treasury` sub-modules, and whether VAT and CT engines run as separate libraries for testability.
7. Where the ASP adapter runs (outbound queue with retries and dead-letter, BullMQ per ADR-0004) and how payloads are archived.
8. Masking in AI context (R-29): enforce in a single data-access layer used by both the API and the AI tool layer.
9. Period locks across modules: does a locked finance period also lock edits to IPCs and subcontract payment certificates that feed it?

### 13.5 Proposed changes to other files (not made by this PR)

- `docs/product/TRACEABILITY.md`: map the ten §12 IDs to this spec and to the releases in section 2.
- `docs/product/VISION.md`: update the R2 and R4 rows to show the finance split, and note e-invoicing dates.
- `docs/ROADMAP.md` and spec 05: confirm the IPC certification event and the R2 scope above.
- `docs/product/modules/01-platform-core.md`: the finance permissions from section 3 were adopted into the permission catalogue (section 3.3) on 2026-12-07.
- An ADR for the native-GL gate criteria (13.1) is recommended before R4 planning.
