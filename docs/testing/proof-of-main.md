# Proof of main

What the tester of `main` has walked in the running product (ledger L-107, playbook §11). One row
for each slice of release 1 that `docs/product/pending-builds.md` counts as on `main`. Nothing here
passes on the strength of reading the code.

**Rows:** 0 passed, 0 failed, 52 not proven.

## How the product is run

`python3 scripts/proof/run.py up` makes a new installation on one machine, from an empty database:
the production profile, the production web build, the role script of a client installation, the
migration job, the key store and its ceremony, the virus scanner (ClamAV), the object store with
its five identities, and a sign-in realm without users. Then, as the runbooks say: the first
administrator, the installation lists, and everything else through the product with real sessions.

Differences from a client's installation: one machine and the host network; PostgreSQL and Valkey
without TLS (the documented opt-out); MinIO as the object store; the identity provider in
development mode; no signature updates for the scanner; not the Helm chart, which is **not proven**.

## The installation that is walked

| Company | Kind | People (role) |
| --- | --- | --- |
| Marina Developments (host) | developer | Huda Karim (administrator, no seat), Karim Zayed (developer representative) |
| Gulf Design Consultants | lead consultant | Mariam Saleh (administrator, resident engineer), Yusuf Amin (document controller) |
| Gulf Build Contracting | main contractor | Omar Haddad (administrator, no seat), Adel Nabil (project manager), Sara Nasser (document controller), Lina Farouk (site engineer), Rami Aziz (quantity surveyor) |
| Al Noor Electrical | nominated subcontractor | on record, no login |

One project, `MT1` Marina Tower, with a structure of ten rows imported by the operator command.

## Slices

| Slice | Story, and what was seen | Result | Head |
| --- | --- | --- | --- |
| P-HOT | Not walked yet | not proven | - |
| P-MIG | Not walked yet | not proven | - |
| P-CAT | Not walked yet | not proven | - |
| P-WEB2 | Not walked yet | not proven | - |
| P-NUM | Not walked yet | not proven | - |
| P-NTF1 | Not walked yet | not proven | - |
| P-NTF2 | Not walked yet | not proven | - |
| P-DOC1 | Not walked yet | not proven | - |
| P-GRT | Not walked yet | not proven | - |
| P-CON | Not walked yet | not proven | - |
| P-PTY | Not walked yet | not proven | - |
| P-MG | Not walked yet | not proven | - |
| P-CAL | Not walked yet | not proven | - |
| P-SCAN | Not walked yet | not proven | - |
| P-KEY | Not walked yet | not proven | - |
| L62-PAY-a | Not walked yet | not proven | - |
| L61-PEOPLE | Not walked yet | not proven | - |
| L59-ONE | Not walked yet | not proven | - |
| L59-SWITCH | Not walked yet | not proven | - |
| L59-VERSION | Not walked yet | not proven | - |
| M02-1 | Not walked yet | not proven | - |
| M02-2a | Not walked yet | not proven | - |
| M02-3a | Not walked yet | not proven | - |
| M02-4a | Not walked yet | not proven | - |
| M02-5a | Not walked yet | not proven | - |
| M02-9a | Not walked yet | not proven | - |
| M02-11b | Not walked yet | not proven | - |
| M02-12b | Not walked yet | not proven | - |
| M03-1 | Not walked yet | not proven | - |
| M03-2 | Not walked yet | not proven | - |
| M03-3a | Not walked yet | not proven | - |
| M04-1 | Not walked yet | not proven | - |
| M04-2a | Not walked yet | not proven | - |
| M04-3a | Not walked yet | not proven | - |
| M05-1a | Not walked yet | not proven | - |
| M05-3a | Not walked yet | not proven | - |
| M06-1a | Not walked yet | not proven | - |
| M06-2a | Not walked yet | not proven | - |
| M07-1 | Not walked yet | not proven | - |
| M09-1 | Not walked yet | not proven | - |
| M09-2 | Not walked yet | not proven | - |
| M10-1 | Not walked yet | not proven | - |
| M10-2a | Not walked yet | not proven | - |
| M11-1a | Not walked yet | not proven | - |
| M11-2a | Not walked yet | not proven | - |
| M11-4a | Not walked yet | not proven | - |
| M11-6a | Not walked yet | not proven | - |
| M12-1a | Not walked yet | not proven | - |
| M18-1 | Not walked yet | not proven | - |
| M18-2 | Not walked yet | not proven | - |
| M23-4b | Not walked yet | not proven | - |
| M23-6b | Not walked yet | not proven | - |

## Set-up steps the runbooks get wrong

| Number | Found | Where |
| --- | --- | --- |
| R-1 | No step plants the key canary; the first-administrator command then warns "No key canary is planted". | `docs/runbooks/first-administrator.md` |
| R-2 | The work packages and locations are listed after seating, but a role limited by location (resident engineer, site engineer) cannot be given before they exist. | `docs/runbooks/first-administrator.md` |
| R-3 | The host's administrator is said to seat and give roles to another company's administrator, but is refused for a role that opens money (project manager). A second administrator of that company has to give it. The runbook does not say so. | `docs/runbooks/first-administrator.md` |
| R-4 | "In the product" has no screens on `main`: projects, companies, invitations and seats exist as routes only (screens: #490, open). | `docs/runbooks/first-administrator.md` |

## Faults

None corrected yet.
