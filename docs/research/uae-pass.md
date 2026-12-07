# UAE PASS: integration research

**Status:** research only. No decision is taken here. Section 5 gives our recommendations, which are separate from the facts. The owner and counsel decide the open questions in section 5.
**Access date:** 2026-12-07 for every fact, unless a different date is given.
**Scope:** what UAE PASS offers relying parties, how a private SaaS vendor onboards, the Keycloak and mobile fit, and what its signing means for construction approvals.

## Source rules used here

- Official sources only: `docs.uaepass.ae` pages, the TDRA-hosted English text of Federal Decree-Law No. 46 of 2021, and our own `docs/security/government-compliance.md` (which cites official pages).
- `[SUMMARY]` marks a fact that came from a model summary of a long official page, not from the page text. Re-check these in staging before relying on them.
- `UNVERIFIED` marks a fact I could not open or confirm. Section 6 lists them for the owner's local browser session.

## Headline findings

1. **Authentication is OAuth 2.0 with a userinfo call.** Staging and production endpoints are published. The scope is `urn:uae:digitalid:profile:general`. Whether UAE PASS issues a standard OIDC ID token is `[SUMMARY]` only (section 3).
2. **Signing needs an account at SOP2 or SOP3.** SOP2 gives an advanced signature. SOP3 gives a qualified signature. A basic SOP1 account cannot sign.
3. **The law gives a qualified e-signature the same effect as a handwritten one.** That is Article 18(3) of Federal Decree-Law No. 46 of 2021. The law does not say which construction approvals need which signature level. That is a sector question for counsel.
4. **Onboarding has four phases and a Service Provider Agreement.** The four phases are verified on the official pages. The trade-licence prerequisite is reported, not confirmed on the official pages read. Fee, timeline and hosting or residency conditions were not found.
5. **The main unknowns are staging-only.** Keycloak brokering, the signed-artifact format, key custody and mobile return flows all need a staging test before we commit to a design.

## 1. What UAE PASS offers relying parties

### 1.1 Account types (level of assurance)

Source: <https://docs.uaepass.ae/quick-start-guide-uae-pass-staging-environment/user-account-types> (access 2026-12-07).

| Type | Verification | Can sign? | Signature level |
| --- | --- | --- | --- |
| SOP1 "Basic" | Email and mobile by one-time password. Emirates ID not verified. | No | None |
| SOP2 "Advanced" | Emirates ID verified by SmartPass, a Dubai ID account, or Emirates ID PIN registration | Yes | Advanced (4-PIN) |
| SOP3 "Qualified" | Emirates ID verified by finger or face biometrics | Yes | Qualified (6-character password). Documents can be added (`Add Document`) |

- The attribute `userType` carries the level. Source: <https://docs.uaepass.ae/resources/attributes-list> (access 2026-12-07).
- Emirates ID verification methods accepted for service providers are biometric, an ICA/MOI check by a back-office agent, and face-to-face checks. A manually typed Emirates ID "cannot be considered as verified attribute". Source: standard implementation guidelines, guideline 24, <https://docs.uaepass.ae/guidelines/use-case-guidelines/standard-implementation-guidelines> (access 2026-12-07).
- Staging accounts: the staging guide says to change `User Type` from SOP1 to SOP3 in the self-care portal to test signing. It also says "Do not downgrade an account from SOP3 to SOP2 or SOP1." Source: <https://docs.uaepass.ae/llms-full.txt> (access 2026-12-07, `[SUMMARY]` for the staging step).

### 1.2 Authentication protocol and endpoints

Source: <https://docs.uaepass.ae/feature-guides/authentication/web-application/endpoints> (access 2026-12-07).

- The docs say the integration "is based on OAuth 2.0". OIDC is not named in the text I read.
- Staging endpoints are under `https://stg-id.uaepass.ae/idshub/`: `authorize`, `token`, `userinfo`, `logout`.
- Production endpoints are the same paths under `https://id.uaepass.ae/idshub/`.
- Scope: `urn:uae:digitalid:profile:general`.
- The token call is server-side with client authentication. The authorization code is single-use and expires in 10 minutes.
- Visitor integrations need extra scopes on the first call to get `profileType` and `unifiedId`. The attribute list marks these as SOP3 only for visitors. Source: attributes list (access 2026-12-07). The exact scope names are `[SUMMARY]`.
- `acr_values`: the web example uses a policy value. A separate on-device value exists for the mobile flow. `[SUMMARY]`.
- A "sop" request parameter to pick the level was **not found** in the pages read.

### 1.3 Attributes returned on userinfo

Source: <https://docs.uaepass.ae/resources/attributes-list> (access 2026-12-07), citizen and resident table. Personal identifiers are marked (PI).

| Attribute | Level | Note |
| --- | --- | --- |
| `userType` | All | Level of assurance |
| `Mobile` (PI) | All | Proven by one-time password at SOP1 |
| `Email` (PI) | All | Proven by one-time password at SOP1 |
| `UUID` (PI) | All | UAE PASS unique user identifier. Not a linking key for us (section 3.2) |
| `firstnameEN` (PI) | All | |
| `lastnameEN` (PI) | All | The table labels this "Given name (English)", which looks like a typo |
| `SPUUID` | SOP2 and SOP3 | Set when a SmartPass account verifies the user |
| `Idn` (PI, Emirates ID number) | SOP2 and SOP3 | Sensitive. See section 3.2 |
| `fullnameEN/AR`, `firstnameAR`, `lastnameAR`, `nationalityEN/AR`, `Gender`, `idType`, `titleEN/AR` | SOP2 and SOP3 | Verified name and profile fields |

- Passport number: **not found**. Date of birth: **not found**.
- Visitors do not get `Idn`. Source: attributes list (access 2026-12-07).

### 1.4 Eligible signing and eSeal services

- **Digital signature (single and multiple document)** is a documented feature. Source: <https://docs.uaepass.ae/feature-guides/signature-integration-guide.md> (access 2026-12-07).
- **eSeal** has pages named "PAdES eSeal Signing" and "CAdES eSeal Signing". I did not open their text, so their content is **UNVERIFIED**.
- **Hash signing** and a **verification API** exist as pages only. **UNVERIFIED** content.

## 2. Onboarding a private-sector service provider

Sources: the onboarding sections of <https://docs.uaepass.ae/llms-full.txt> (access 2026-12-07, `[SUMMARY]` for everything past the first 40,000 characters), the standard implementation guidelines (<https://docs.uaepass.ae/guidelines/use-case-guidelines/standard-implementation-guidelines>, access 2026-12-07), and our `docs/security/government-compliance.md` row GOV-17, which cites the official onboarding page.

### Who may apply

- Any service provider may start. The request goes through the UAE PASS Developer Portal, `https://uaepass.ae/developers` (linked from the docs). The request must state the entity type, Government or Private.
- **Reported, not confirmed on the official pages read:** a private entity must supply a valid UAE trade licence. The docs I read mention this, but the pages I could open do not state it. GOV-17 marks it UNVERIFIED too.
- We are a SaaS vendor. Our clients may be government entities. Whether a vendor onboards as private, or on behalf of a government client, is an open question (section 5).

**Phases** (verified on the official pages, GOV-17)

1. **Initiation:** questionnaires for authentication, digital signature, eSeal, hash signing and data sharing, a workflow diagram, UI mockups, and use-case approval. The emirate of registration decides which onboarding team handles the case.
2. **Development:** staging credentials are shared. The SPA (private) or MOU (government) signing starts.
3. **Assessment:** the team checks each tested scenario against its checklist. A private entity must complete the SPA before go-live.
4. **Go live:** a go-live form, then production credentials are issued. Credentials are issued only after the use case is approved.

**Documents named:** questionnaires, the SPA (private) or MOU (government), the workflow diagram, UI mockups, and the redirect URLs for staging and production. Source: standard guidelines, guideline 15.

### Not found in the pages read

- Fee.
- Typical approval time. The docs say non-standard use cases "may extend the overall processing time".
- Privacy policy requirement. A third-party source says one is needed, but the official pages I read do not list it. **UNVERIFIED.**
- Emirate-level authority requirement. **Not found.**
- Hosting or data-residency conditions. **Not found.**

**Staging access:** "Accounts can be created in staging from any location as there are no restrictions from UAE PASS end." Source: `[SUMMARY]` from llms-full (access 2026-12-07).

## 3. Technical fit with Keycloak and our apps

### 3.1 Can Keycloak broker UAE PASS as an OIDC identity provider?

- **Probably, but not verified.** UAE PASS uses OAuth 2.0 with a userinfo endpoint. Third-party guides show UAE PASS working behind other identity brokers.
- The docs say an ID token is issued "if the scope was openid requested". This is `[SUMMARY]`. If the ID token and its claims are not standard, the broker may need a custom mapper.
- Keycloak's own documentation was not fetched for this research.
- **Action:** a staging spike is needed. It should check the token response, the `sub` value, the userinfo claims and the logout behaviour.

### 3.2 Identity linking

### Facts

- The UAE PASS attributes available for matching are `UUID` (all levels), `Idn` (SOP2 and SOP3 only), `Email` and `Mobile` (all levels). Source: attributes list (access 2026-12-07).
- `Idn` is a personal identifier. Under our data classification it is S3 (identity documents are S3 in `docs/development.md`). ADR-0005 requires application-level field encryption and logged access for such fields.
- The `sub` claim is the subject identifier. Source: `[SUMMARY]` from the docs and third-party guides.

**Our rule** (ADR-0011, PR #29; not on `main` yet)

- Keycloak links the broker identity at first login.
- The app links a tenant user only through the Keycloak token `sub`, when the holder accepts a single-use invitation. ADR-0011 identifies a person by `iss` and `sub`, and refuses unlinked identities.
- **Never** auto-link or match on UAE PASS `UUID`, `Idn`, email or mobile.
- SOP1 email and mobile are one-time-password proofs only. They prove control of a channel, not identity.
- Do not store the full userinfo response. Keep only the fields we use.
- If `Idn` is ever needed, store it encrypted, and only for a use case that needs it.

### 3.3 Logout

- A logout endpoint exists: `https://stg-id.uaepass.ae/idshub/logout` (staging) and `https://id.uaepass.ae/idshub/logout` (production). Source: endpoints page (access 2026-12-07).
- The docs say the relying party "should make sure to logout the user from UAEPASS when user clicks on Logout". Source: `[SUMMARY]`.
- The parameter set is `[SUMMARY]`: a `redirect_uri` for the return URL. **Not found** in the pages read: `id_token_hint` and `post_logout_redirect_uri`. Test both in staging.

### 3.4 Mobile app flows

- The mobile docs say extra steps are needed when the app is installed. Source: <https://docs.uaepass.ae/feature-guides/authentication/mobile-application/introduction.md> (access 2026-12-07).
- `[SUMMARY]` flow: the app switch uses a deep link with a success URL and a failure URL. On success the app returns an access code. If the app is not installed, the user signs in with an identifier and confirms a push on another device.
- `[SUMMARY]` schemes: `uaepass://` (production) and `uaepassstg://` (staging). Android package names are also listed.
- Signing from a native app: **not found** in the signing pages read.
- Our Expo mobile app would need an in-app browser or a deep-link return. **UNVERIFIED** until tested on staging.

## 4. Signing

### 4.1 How a signature request works

Source: <https://docs.uaepass.ae/feature-guides/signature-integration-guide/digital-signature-single-document/signing-guide.md> (access 2026-12-07).

- It is an API flow. A document signature portal or application calls it for a user who has logged in.
- The steps are: get a token; create a signer process; sign the document; obtain the signed document; configure LTV (long-term validation); delete the document.
- UAE PASS authentication must come first, to confirm the same user is signing. The docs say this is mandatory.
- The artifact is a PDF. The docs show a signed sample PDF.

### 4.2 Signed artifact format and key custody

- **Format: UNVERIFIED.** PAdES and CAdES appear as page titles. The LTV sample contains an XAdES profile. Which format the user signature uses is not confirmed.
- **Key custody: UNVERIFIED.** The docs say signing uses "the digital identity issued to individual and/or organizations". Whether the key is the user's own or a server-side certificate is not stated. The staging guide says "create signing certificates" and "Set Signing credentials", which suggests certificates tied to the account (`[SUMMARY]`).

### 4.3 Legal recognition under UAE law

Source for all articles: Federal Decree-Law No. 46 of 2021 on Electronic Transactions and Trust Services, TDRA English translation, <https://tdra.gov.ae/-/media/About/Trust-Services/Laws-and-regulations/Federal-Decree-Law-No-46-OF-2021-On-Electronic-Transactions-and-Trust-Services-EN-(2).ashx> (access 2026-12-07). This is an unofficial translation. The Arabic text prevails.

- **Article 18(3):** "A Qualified E-Signature shall be deemed equally authentic to a handwritten signature and shall have the same legal effect so long as it meets the conditions stipulated in this Decree-Law and the Executive Regulation thereof."
- **Article 18(7):** an advanced e-signature "shall be relied upon and have legal effect so long as the conditions prescribed" are met.
- **Article 19:** defines an advanced e-signature. It must be linked to the signatory, identify the signatory, and detect any change to the signed data.
- **Article 20(1):** a qualified e-signature is valid when it is made with a valid qualified certificate and a qualified device.
- **Article 8(1):** where a law requires a signature, the requirement is met if the means identifies the person and shows intent, and either the means is qualified for the purpose, or it meets the identification test alone or with other evidence.
- **Article 28(2):** a person may use any form of e-signature unless another law says otherwise.
- **Article 28(5)–(6):** government entities must accept persons' e-signatures and Digital IDs. They may issue permits, decisions and approvals in electronic form.
- **Article 37:** qualified trust services from providers outside the UAE are recognised if they are "on a comparable level" to UAE providers.
- **UAE PASS is not named in the law text.** I searched the full translation.
- **UAE PASS as a qualified trust service provider:** several commercial sites say so. I found no official TDRA source for it. The TDRA page I could reach does not list it. **UNVERIFIED.** This matters because Article 20 depends on qualified providers.
- **Construction approvals:** the law sets the general rule but says nothing about which municipal or authority approvals need a qualified signature. That is decided by sector rules, which are not read here. Open question for counsel.

## 5. Recommendations (ours, not facts)

Everything in this section is our advice. It is not a fact from the sources above.

### 5.1 Risks

- **Staging-only evidence.** Most technical facts come from staging docs and summaries. Production behaviour may differ.
- **Unknown lead time and cost.** Neither is published. The SPA step can block go-live. GOV-17 treats approval as a gate we do not control.
- **Signing depends on a third party.** Qualified signing needs SOP3, which needs a biometric check on the user's side.
- **Personal data.** `Idn` and the names are personal data. Retention and encryption rules apply (section 3.2).
- **Legal status unclear.** Whether a UAE PASS signature suffices for each construction approval is not known. A wrong assumption here would be expensive.

### 5.2 Constraints from ADR-0011 (browser session model, PR #29)

- **Logout.** ADR-0011 ends the local session and the Keycloak session server to server. Ending the UAE PASS SSO session is a separate decision. Decide it before go-live, since UAE PASS is a second identity provider behind Keycloak.
- **Step-up.** Signing needs fresh UAE PASS authentication by the same `sub`. We also need an ACR or level-of-assurance mapping for SOP2 and SOP3. ADR-0011 already checks `acr` and `auth_time` for step-up.
- **Signing tokens** stay server-side under the confidential client. They never reach the browser.

### 5.3 Default signature levels (ours, for counsel to confirm)

- Routine site approvals use simple or advanced signatures. Article 28(2) allows any form of e-signature unless another law says otherwise.
- Use a qualified signature only where a statute or the contract requires it.
- Counsel confirms the sector rules before any approval type is set to qualified.

### 5.4 Open questions for the owner or counsel

1. Which government clients need UAE PASS login or signing, and when? RTA and DEWA were named as likely clients.
2. For which approvals does the sector rule require a qualified signature? Which need only an advanced one, and which accept any e-signature?
3. Do we onboard as a private entity (trade licence and SPA, as reported), or does a government client sponsor us?
4. Is there a fee for onboarding or per-transaction use?
5. Does a privacy policy need to be published for UAE PASS?
6. Are there hosting or residency conditions for UAE PASS data flows? If so, which?

### 5.5 Recommendation on timing

- **Start the onboarding request early in R1.** GOV-17 treats approval as a gate we do not control. Starting early costs little.
- **Build the Keycloak broker in R2,** before the first government pilot, if a pilot client needs UAE PASS login. Test in staging first (section 3.1). Spec 01 currently puts UAE PASS in R4, so this is a change to the plan.
- **Keep signing in R4,** as the current plan says. In R2, run a short staging spike to settle the artifact format, key custody and the SOP3 test flow.
- **Do not use UAE PASS signing as the only approval evidence** until counsel confirms the sector rules (section 5.4, question 2).

## 6. UNVERIFIED list (for the owner's local browser session)

1. OIDC versus OAuth 2.0: is an ID token issued, and what are its claims? (sections 1.2, 3.1)
2. Visitor first-call scope names for `profileType` and `unifiedId`. (1.2)
3. Full logout parameters, including `id_token_hint` and `post_logout_redirect_uri`. (3.3)
4. Mobile deep-link details, success and failure URL behaviour, and the Expo return flow. (3.4)
5. Signed-artifact format: PAdES, CAdES or XAdES. (4.2)
6. Key custody: the user's key or a server certificate. (4.2)
7. eSeal, hash-signing and multi-document signing content. (1.4)
8. Trade-licence prerequisite, approval time, privacy policy and Emirate-level authority requirements. (2)
9. Fee and hosting or residency for UAE PASS. (2)
10. Whether UAE PASS is a designated qualified trust service provider, and whether it is on the UAE Trusted List. (4.3)
11. The full official text of the staging guide, the middle and final parts of the llms-full dump, and the developer portal (`uaepass.ae/developers`, which returned no content to the fetch tool). (throughout)

## 7. Reconciliation with the repo and gaps

### Reconciled

- **`docs/security/government-compliance.md`** is on `main` (v0.1). Its GOV-17 row says UAE PASS is R4 only, that the four onboarding phases are verified, and that the trade-licence prerequisite, approval time and SaaS eligibility are unverified. This research agrees with all of that.
- **GOV-17 also says** there is no early sign-in option and no onboarding lead-time plan. Section 5.5 recommends both.
- **ADR-0011** (browser session model, PR #29) was read from the PR head. It is not on `main` and not yet accepted. Its identity-linking, logout and step-up rules are in sections 3.2, 3.3 and 5.2.
- **`docs/security/threat-model.md`** was not read for this document. Its identity threats (T-11) are relevant to section 3.2 and should be checked against it.

### Gaps still open

- `uaelegislation.gov.ae` returned HTTP 403, so the law text is the TDRA-hosted unofficial English translation. The Arabic text prevails.
- Only about 40,000 of the 275,000 characters of the UAE PASS docs dump were read verbatim. Facts from the rest are marked `[SUMMARY]`.
- The developer portal `uaepass.ae/developers` returned no content to the fetch tool.
