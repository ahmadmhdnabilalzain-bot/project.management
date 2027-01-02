# External inspection records (M07-3a)

Design: `docs/design/04-quality.md` §2.5. Certificates and reports of bodies with no sign-in:
authorities (L-040), laboratories and inspection agencies (L-042). API under
`/v1/projects/{projectId}/external-inspection-records`. Authority **inspections** are not here: the
build plan gives them to M12.

| Who                                                        | May                                                   |
| ---------------------------------------------------------- | ----------------------------------------------------- |
| Anyone with `wir:view` on the project, the client included | Read every record and its files                       |
| The main contractor (`wir:create`)                         | Record every kind, the authority certificate included |
| A lead or supervision consultant (`wir:inspect`)           | Record laboratory and agency reports and tags         |
| The recording company only                                 | Change the record and add files                       |

Rights are the interim `wir:*` ones of design §9.3. The reference is `XIR-<project>-<seq>`, the
design's proposal. The kind is fixed after recording, because it decides who may write.

Not built: removing or voiding a record, `source_org_id` (R2), the offer of an NCR or blocker on a
failed outcome, events, and the screens.
