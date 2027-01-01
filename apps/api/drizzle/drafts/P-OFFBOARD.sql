-- Offboarding a person (M11-2a, design staff documents 3.8): pm_app may now close a record. The
-- trigger person_record_rules already refuses any change to a closed one, and the check
-- person_record_offboarded_has_dates requires both dates. Rollback: REVOKE the same columns.
GRANT UPDATE ("status", "offboarded_at", "end_of_service_at") ON "person_record" TO "pm_app";
