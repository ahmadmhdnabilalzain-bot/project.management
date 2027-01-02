import type { Pool } from 'pg';
import { TABLE_CLASSES, type TableClass } from '../../src/platform/database/table-classes.js';

/**
 * Which free-text columns the money guard must cover (conventions section 7.8): every text or
 * JSON column that `pm_app` can write on a WSH, GRT or TND table. Each is declared here, so a new
 * column cannot ship without a decision.
 */
export type TextColumnDeclaration =
  /** Free text: the contract schema or service that runs it through the guard. */
  | { readonly guardedBy: string }
  /** Never typed by a person: say why. */
  | { readonly notFreeText: string };

/** Keyed `table.column`. */
export const TEXT_COLUMN_DECLARATIONS: Readonly<Record<string, TextColumnDeclaration>> = {
  'ai_project_feature_settings.feature': { notFreeText: 'CHECK list' },
  'closeout_item.category': { notFreeText: 'CHECK list' },
  'closeout_item.discipline_code': { notFreeText: 'capitals and digits (CHECK constraint)' },
  'closeout_item.not_applicable_reason': {
    guardedBy: 'CloseoutItemService.setApplicability: MoneyGuard.checkAll',
  },
  'closeout_item.ref': { notFreeText: 'issued by NumberingService' },
  'closeout_item.standard_key': { notFreeText: 'a key of the standard list in code' },
  'closeout_item.status': { notFreeText: 'CHECK list' },
  'closeout_item.system_label': {
    guardedBy: 'CloseoutItemService.create and update: MoneyGuard.checkAll',
  },
  'closeout_item.title_ar': {
    guardedBy: 'CloseoutItemService.create and update: MoneyGuard.checkAll',
  },
  'closeout_item.title_en': {
    guardedBy: 'CloseoutItemService.create and update: MoneyGuard.checkAll',
  },
  'closeout_item_round.manifest_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'closeout_item_round.note': {
    guardedBy: 'CloseoutSubmissionService.submit: MoneyGuard.checkAll',
  },
  'closeout_item_round.outcome': { notFreeText: 'CHECK list' },
  'closeout_item_round_file.name': {
    notFreeText: 'copied from a guarded file name, or a drawing number and revision',
  },
  'handover_attestation.kind': { notFreeText: 'CHECK list' },
  'handover_attestation.reason': {
    guardedBy: 'HandoverAttestationService.record: MoneyGuard.checkAll',
  },
  'attendance_event_decision.decision': { notFreeText: 'CHECK list' },
  'attendance_event_decision.refusal_reason': { notFreeText: 'CHECK list' },
  'authority_documents.authority_key': {
    notFreeText: 'copied from the requirement, from the rule pack',
  },
  'authority_documents.correction_reason': {
    guardedBy: 'AuthorityRegisterService.upload: MoneyGuard.checkAll',
  },
  'authority_documents.no_expiry_reason': {
    guardedBy: 'AuthorityRegisterService.upload: MoneyGuard.checkAll',
  },
  'authority_documents.reference_no': {
    guardedBy: 'AuthorityRegisterService.upload: MoneyGuard.checkAll',
  },
  'authority_documents.status': { notFreeText: 'CHECK list' },
  'authority_project_profiles.attributes': {
    notFreeText: 'closed names with enum, number or boolean values (projectAttributesSchema)',
  },
  'authority_project_profiles.emirate': {
    notFreeText: 'a closed list (emirateCodeSchema), or empty for federal',
  },
  'authority_project_profiles.free_zone': { notFreeText: 'a lower-case slug (jurisdictionSchema)' },
  'authority_project_profiles.jurisdiction_level': { notFreeText: 'CHECK list' },
  'authority_requirements.obtained_by_allowed': {
    notFreeText: 'party types copied from the rule pack',
  },
  'authority_requirements.source_title': { notFreeText: 'copied from the rule pack' },
  'authority_requirements.source_url': { notFreeText: 'copied from the rule pack' },
  'authority_requirements.waiver_reason': {
    guardedBy: 'AuthorityWaiverService.request: MoneyGuard.checkAll',
  },
  'blocker_updates.kind': { notFreeText: 'CHECK list' },
  'blocker_updates.lang': { notFreeText: 'CHECK list' },
  'blocker_updates.note': { guardedBy: 'BlockerLifecycleService.apply: MoneyGuard.checkAll' },
  'blocker_updates.status_after': { notFreeText: 'CHECK list' },
  'blocker_updates.status_before': { notFreeText: 'CHECK list' },
  'blockers.cancel_reason': {
    guardedBy: 'BlockerLifecycleService.apply: MoneyGuard.checkAll',
  },
  'blockers.cause_authority_kind': { notFreeText: 'CHECK list' },
  'blockers.cause_class': { notFreeText: 'CHECK list' },
  'blockers.client_fingerprint': { notFreeText: 'SHA-256 in hex (CHECK constraint)' },
  'blockers.discipline': { notFreeText: 'a discipline code (CHECK constraint)' },
  'blockers.description': { guardedBy: 'BlockerService.raise: MoneyGuard.checkAll' },
  'blockers.impact_level': { notFreeText: 'CHECK list' },
  'blockers.lang': { notFreeText: 'CHECK list' },
  'blockers.neutral_cause': { notFreeText: 'CHECK keeps it NULL' },
  'blockers.reason_category': { notFreeText: 'CHECK list' },
  'blockers.ref': { notFreeText: 'issued by NumberingService' },
  'blockers.resolution_basis': { notFreeText: 'CHECK list' },
  'blockers.source_kind': { notFreeText: 'CHECK list' },
  'blockers.source_ref_type': { notFreeText: 'CHECK list' },
  'blockers.status': { notFreeText: 'CHECK list' },
  'blockers.title_ar': { guardedBy: 'BlockerService.raise: MoneyGuard.checkAll' },
  'blockers.title_en': { guardedBy: 'BlockerService.raise: MoneyGuard.checkAll' },
  'form_submission_revisions.correction_reason': {
    guardedBy: 'A copy of form_submissions.correction_reason, taken at the signature.',
  },
  'form_submission_revisions.ref': {
    notFreeText: 'A copy of form_submissions.ref, issued by NumberingService.',
  },
  'form_submission_revisions.sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'form_submission_revisions.values': {
    guardedBy: 'A copy of the draft values, checked again by SubmissionContent.check at submit.',
  },
  'form_submissions.correction_reason': {
    guardedBy: 'SubmissionContent.checkReason: MoneyGuard.check',
  },
  'form_submissions.draft_values': { guardedBy: 'SubmissionContent.check: MoneyGuard.check' },
  'form_submissions.ref': { notFreeText: 'issued by NumberingService' },
  'form_submissions.status': { notFreeText: 'CHECK list' },
  'drawing_notes.document': {
    guardedBy: 'DrawingNotesService.save: MoneyGuard.checkAll; a share copies what was saved',
  },
  'drawing_notes.file_sha256': { notFreeText: 'A hash the server computes.' },
  'markup_annotations.geometry': { notFreeText: 'Numbers the markup schema checks.' },
  'markup_annotations.kind': { notFreeText: 'A closed list the markup schema checks.' },
  'markup_annotations.text': { guardedBy: 'MarkupService.saveLayer: MoneyGuard.checkAll' },
  'markup_layers.canonical_sha256': { notFreeText: 'A hash the server computes.' },
  'markup_layers.colour_token': { notFreeText: 'A closed list the server picks from.' },
  'progress_entry.correction_reason': {
    guardedBy: 'recordProgressEntrySchema.correctionReason',
  },
  'progress_verification.comment': { guardedBy: 'verifyProgressEntrySchema.comment' },
  'milestone.code': { guardedBy: 'createMilestoneSchema.code (moneyFreeText)' },
  'milestone.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'milestone.name_ar': { guardedBy: 'createMilestoneSchema and updateMilestoneSchema.nameAr' },
  'milestone.name_en': { guardedBy: 'createMilestoneSchema and updateMilestoneSchema.nameEn' },
  'milestone.stage_key': { notFreeText: 'A closed list (CHECK constraint).' },
  'progress_alert.facts': { notFreeText: 'Dates and day counts the evaluator computes.' },
  'progress_alert.rule_key': { notFreeText: 'A rule key the evaluator takes from a list in code.' },
  'progress_alert.severity': { notFreeText: 'A closed list (CHECK constraint).' },
  'progress_alert.state': { notFreeText: 'A closed list (CHECK constraint).' },
  'progress_alert.subject_type': { notFreeText: 'A closed list (CHECK constraint).' },
  'baseline_decision.comment': { guardedBy: 'returnBaselineSchema.comment' },
  'baseline_decision.decision': { notFreeText: 'A closed list (CHECK constraint).' },
  'baseline_decision.programme_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'baseline_programme.reason': { guardedBy: 'lockBaselineSchema.reason' },
  'baseline_programme.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'baseline_programme.programme_sha256': { notFreeText: 'the hash of a locked programme' },
  'baseline_import.file_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'baseline_import.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'baseline_import.report': {
    notFreeText: 'line numbers, column names and fault codes of a file that only its company reads',
  },
  'baseline_import.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'tender_boq_items.description_ar': {
    guardedBy: 'PackageService.replaceBoqItems: MoneyGuard.check',
  },
  'tender_boq_items.description_en': {
    guardedBy: 'PackageService.replaceBoqItems: MoneyGuard.check',
  },
  'tender_boq_items.item_no': { guardedBy: 'PackageService.replaceBoqItems: MoneyGuard.check' },
  'tender_boq_items.section': { guardedBy: 'PackageService.replaceBoqItems: MoneyGuard.check' },
  'tender_boq_items.uom': { guardedBy: 'PackageService.replaceBoqItems: MoneyGuard.check' },
  'tender_criteria.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'tender_criteria.label_ar': { guardedBy: 'PackageService.replaceCriteria: MoneyGuard.check' },
  'tender_criteria.label_en': { guardedBy: 'PackageService.replaceCriteria: MoneyGuard.check' },
  'tender_invitations.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'tender_issue_items.file_sha256': { notFreeText: 'Copied from the stored attachment.' },
  'tenders.contract_form': { notFreeText: 'A closed list (CHECK constraint).' },
  'tenders.envelope_mode': { notFreeText: 'A closed list (CHECK constraint).' },
  'tenders.evaluation_method': { notFreeText: 'A closed list (CHECK constraint).' },
  'wbs_progress_config.discipline': { notFreeText: 'a trade code, its shape enforced by a check' },
  'wbs_progress_config.progress_method': { notFreeText: 'A closed list (CHECK constraint).' },
  'wbs_progress_config.uom': { notFreeText: 'a unit of at most 16 letters, digits and /%.' },
  'progress_weight_set.basis': { notFreeText: 'A closed list (CHECK constraint).' },
  'progress_weight_set.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'progress_weight_set.tree_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'progress_verification.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'attachments.declared_content_type': { notFreeText: 'one of the configured allowed types' },
  'attachments.original_filename': { guardedBy: 'createUploadSchema.filename (moneyFreeText)' },
  'attachments.refusal_reason': { notFreeText: 'set by the scan, from a fixed list' },
  'attachments.record_type': { notFreeText: 'a registered record type key' },
  'attachments.status': { notFreeText: 'set by the status machine' },
  'attachments.storage_key': { notFreeText: 'generated by the server from ids' },
  'drawing_pin_placements.status': { notFreeText: 'one of three, enforced by a check' },
  'drawing_pins.subject_type': { notFreeText: 'a registered record type key' },
  'drawing_revision_sheets.file_sha256': { notFreeText: 'a hash the server computed' },
  'grt_conversion_jobs.failure_code': { notFreeText: 'a code, its shape enforced by a check' },
  'grt_conversion_jobs.record_type': { notFreeText: 'a registered record type key' },
  'grt_conversion_jobs.report': {
    notFreeText:
      'written by the worker only: page sizes, and names of fonts, references and object kinds read from the drawing file, which is itself on the record',
  },
  'grt_conversion_jobs.result_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'grt_conversion_jobs.source_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'grt_conversion_jobs.status': { notFreeText: 'set by the lease statements, enforced by a check' },
  'grt_document_jobs.failure_code': { notFreeText: 'a code, its shape enforced by a check' },
  'grt_document_jobs.record_type': { notFreeText: 'a registered record type key' },
  'grt_document_jobs.result_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'grt_document_jobs.source_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'grt_document_jobs.status': { notFreeText: 'set by the lease statements, enforced by a check' },
  'grt_document_pages.body': {
    notFreeText:
      'read by the server from a file; only who opens that file reads it (search sources)',
  },
  'grt_document_pages.record_type': { notFreeText: 'a registered record type key' },
  'grt_ocr_jobs.failure_code': { notFreeText: 'a code, its shape enforced by a check' },
  'grt_ocr_jobs.record_type': { notFreeText: 'a registered record type key' },
  'grt_ocr_jobs.source_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'grt_ocr_jobs.status': { notFreeText: 'set by the lease statements, enforced by a check' },
  'grt_text_jobs.failure_code': { notFreeText: 'a code, its shape enforced by a check' },
  'grt_text_jobs.record_type': { notFreeText: 'a registered record type key' },
  'grt_text_jobs.source_sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'grt_text_jobs.status': { notFreeText: 'set by the lease statements, enforced by a check' },
  'grt_document_render_jobs.failure_code': { notFreeText: 'a code, its shape enforced by a check' },
  'grt_document_render_jobs.failure_detail': {
    notFreeText: 'kinds, field paths, code points and font names of a content error, never text',
  },
  'grt_document_render_jobs.locale': { notFreeText: 'en or ar, enforced by a check' },
  'grt_document_render_jobs.record_type': { notFreeText: 'a registered record type key' },
  'grt_document_render_jobs.result_sha256': {
    notFreeText: '64 hex characters, enforced by a check',
  },
  'grt_document_render_jobs.status': {
    notFreeText: 'set by the lease statements, enforced by a check',
  },
  'grt_document_render_jobs.template': {
    notFreeText: 'a template id, its shape enforced by a check',
  },
  'grt_document_render_snapshots.content': {
    notFreeText: 'the data of a document, copied from stored fields that were checked when written',
  },
  'grt_document_render_snapshots.record_type': { notFreeText: 'a registered record type key' },
  'grt_attachments.declared_content_type': { notFreeText: 'one of the configured allowed types' },
  'grt_attachments.refusal_reason': { notFreeText: 'set by the scan, from a fixed list' },
  'grt_attachments.original_filename': { guardedBy: 'createUploadSchema.filename (moneyFreeText)' },
  'grt_attachments.origin': { notFreeText: 'uploaded or generated, enforced by a check' },
  'grt_attachments.record_type': { notFreeText: 'a registered record type key' },
  'grt_attachments.sha256': { notFreeText: '64 hex characters, enforced by a check' },
  'grt_attachments.status': { notFreeText: 'set by the status machine' },
  'grt_attachments.storage_key': { notFreeText: 'generated by the server from ids' },
  'grt_document_render_jobs.asks_by_org': {
    notFreeText: 'a count for each company id, written by the server',
  },
  'contract.kind': { notFreeText: 'one of a fixed set (contract_kind_valid)' },
  'contract.contract_form': { notFreeText: 'one of a fixed set (contract_form_valid)' },
  'contract.pricing_basis': { notFreeText: 'one of a fixed set (contract_pricing_basis_valid)' },
  // P-CON-1 ships no route or writer of these two; the service that adds one (P-CON-2) runs the guard.
  'payment_claim.stage': { notFreeText: 'CHECK list' },
  'payment_claim_notice.reminder': { notFreeText: 'CHECK list' },
  'payment_claim_step.kind': { notFreeText: 'CHECK list' },
  'payment_claim_step.note': {
    guardedBy: 'PaymentClaimService.act and changeDue: MoneyGuard.checkAll',
  },
  'payment_claim_step.stage_from': { notFreeText: 'a stage the service writes' },
  'payment_claim_step.stage_to': { notFreeText: 'a stage the service writes' },
  'contract.reference': {
    guardedBy: 'createContractSchema and updateContractSchema (@pm/contracts)',
  },
  'contract_date_entries.contract_kind': { notFreeText: "always 'main' (CHECK)" },
  'contract_date_entries.kind': { notFreeText: 'a closed list (CHECK constraint)' },
  'contract_date_entries.reason': { guardedBy: 'appendContractDateSchema.reason (moneyFreeText)' },
  'contract.title': { guardedBy: 'createContractSchema and updateContractSchema (@pm/contracts)' },
  'project_early_works.evidence_kind': {
    notFreeText:
      'A record type named by the module that marks early works (CHECK: lower-case code).',
  },
  'project_stage_transitions.evidence_kind': {
    notFreeText: 'A record type named by the module that moves the stage (CHECK: lower-case code).',
  },
  'project_stage_transitions.from_stage': { notFreeText: 'One of the six stages (CHECK).' },
  'project_stage_transitions.reason': { guardedBy: 'ProjectStages.open and reopenDesign' },
  'project_stage_transitions.reason_code': { notFreeText: 'A closed list (CHECK constraint).' },
  'project_stage_transitions.to_stage': { notFreeText: 'One of the six stages (CHECK).' },
  'position_holder.contact_name': {
    guardedBy: 'OrgChartService.addHolder and updateHolder: MoneyGuard.checkAll',
  },
  'position_holder.contact_visibility': { notFreeText: 'A closed list (CHECK constraint).' },
  'position_holder.contact_work_email': { notFreeText: 'An e-mail address the schema checks.' },
  'position_holder.contact_work_phone': { notFreeText: 'Digits and signs only, by the schema.' },
  'position_holder.holder_kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'project_position.slot_label': {
    guardedBy: 'OrgChartService.createSeat and updateSeat: MoneyGuard.checkAll',
  },
  'project_position.title_ar': {
    guardedBy: 'OrgChartService.createSeat and updateSeat: MoneyGuard.checkAll',
  },
  'project_position.title_en': {
    guardedBy: 'OrgChartService.createSeat and updateSeat: MoneyGuard.checkAll',
  },
  'responsibility_rows.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'responsibility_rows.note': {
    guardedBy: 'ResponsibilityService.create and change: MoneyGuard.checkAll',
  },
  'responsibility_rows.retired_reason': {
    guardedBy: 'ResponsibilityService.retire: MoneyGuard.checkAll',
  },
  'project_hse_limits.limit_key': { notFreeText: 'A closed list (CHECK constraint).' },
  'project_hse_limits.source_note': { guardedBy: 'HseLimitService.put: MoneyGuard.checkAll' },
  'ptw_checks.check_key': { notFreeText: 'A closed list of the server checks.' },
  'ptw_checks.detail': { notFreeText: 'A closed list of the server checks.' },
  'ptw_checks.phase': { notFreeText: 'A closed list (CHECK constraint).' },
  'ptw_conflict_acks.reason': {
    guardedBy: 'PermitLifecycle.acknowledge: MoneyGuard.checkAll',
  },
  'ptw_permits.description': { guardedBy: 'PermitService create and edit: MoneyGuard.checkAll' },
  'ptw_permits.files': { notFreeText: 'File roles of a closed list and attachment ids.' },
  'ptw_permits.handback_note': { guardedBy: 'PermitLifecycle.close: MoneyGuard.checkAll' },
  'ptw_permits.lang': { notFreeText: 'A closed list (CHECK constraint).' },
  'ptw_permits.ref': { notFreeText: 'A number the numbering service made.' },
  'ptw_permits.rejected_reason': {
    guardedBy: 'WorkflowEngineService decision comment: MoneyGuard.checkAll',
  },
  'ptw_permits.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'ptw_permits.suspended_reason': {
    guardedBy: 'PermitLifecycle.suspend: MoneyGuard.checkAll',
  },
  'ptw_permits.team_roles': { notFreeText: 'Team roles of a closed list.' },
  'ptw_permits.type_key': { notFreeText: 'A closed list (CHECK constraint).' },
  'ptw_readings.instrument_ref': { guardedBy: 'PermitService.addReading: MoneyGuard.checkAll' },
  'ptw_readings.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'ptw_status_history.cause': { notFreeText: 'A closed list (CHECK constraint).' },
  'ptw_status_history.from_status': { notFreeText: 'A closed list (CHECK constraint).' },
  'ptw_status_history.to_status': { notFreeText: 'A closed list (CHECK constraint).' },
  'man_hours.source': { notFreeText: 'A closed list (CHECK constraint).' },
  'man_hours.source_note': { guardedBy: 'ManHoursService.add and correct: MoneyGuard.checkAll' },
  'man_hours.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'incident_authority_notices.duration_unit': { notFreeText: 'Copied from the rule pack.' },
  'incident_authority_notices.mark': { notFreeText: 'A closed list (CHECK constraint).' },
  'incident_authority_notices.method': { notFreeText: 'A closed list (CHECK constraint).' },
  'incident_authority_notices.pack_id': { notFreeText: 'Copied from the rule pack.' },
  'incident_authority_notices.pack_version': { notFreeText: 'Copied from the rule pack.' },
  'incident_authority_notices.recipients': { notFreeText: 'Copied from the rule pack.' },
  'incident_authority_notices.rule_key': { notFreeText: 'Copied from the rule pack.' },
  'incident_authority_notices.source_title': { notFreeText: 'Copied from the rule pack.' },
  'incident_authority_notices.source_url': { notFreeText: 'Copied from the rule pack.' },
  'incident_authority_notices.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'incident_authority_notices.not_required_reason': {
    guardedBy: 'IncidentNoticeService: MoneyGuard.checkAll',
  },
  'incident_authority_notices.reference_no': {
    guardedBy: 'IncidentNoticeService: MoneyGuard.checkAll',
  },
  'incidents.site_authority_area': { notFreeText: 'A closed list (the service).' },
  'incidents.site_emirate': { notFreeText: 'A closed list (the contract).' },
  'incident_cases.injury_class': { notFreeText: 'A closed list (CHECK constraint).' },
  'incident_actions.description': { guardedBy: 'IncidentActionService.add: MoneyGuard.checkAll' },
  'incident_actions.shared_description': {
    guardedBy: 'IncidentActionService.add: MoneyGuard.checkAll',
  },
  'incident_actions.done_note': { guardedBy: 'IncidentActionService.done: MoneyGuard.checkAll' },
  'incident_actions.returned_reason': {
    guardedBy: 'IncidentActionService.verify: MoneyGuard.checkAll',
  },
  'incident_actions.ref': { notFreeText: 'Built by the server from the incident number.' },
  'incident_actions.type': { notFreeText: 'A closed list (check constraint).' },
  'incident_actions.status': { notFreeText: 'A closed list (check constraint).' },
  'incident_actions.language': { notFreeText: 'A closed list (check constraint).' },
  'incident_actions.effectiveness_result': { notFreeText: 'A closed list (check constraint).' },
  'incident_causes.statement': {
    guardedBy: 'IncidentInvestigationService.setCauses: MoneyGuard.checkAll',
  },
  'incident_causes.kind': { notFreeText: 'A closed list (check constraint).' },
  'incident_causes.category': { notFreeText: 'A closed list (check constraint).' },
  'incident_investigations.returned_reason': {
    guardedBy: 'IncidentInvestigationService.review: MoneyGuard.checkAll',
  },
  'incident_investigations.level': { notFreeText: 'A closed list (check constraint).' },
  'incident_investigations.method': { notFreeText: 'A closed list (check constraint).' },
  'incident_investigations.status': { notFreeText: 'A closed list (check constraint).' },
  'incidents.work_resumed_note': {
    guardedBy: 'IncidentCloseService.resumeWork: MoneyGuard.checkAll',
  },
  'incident_class_history.occurrence_type': { notFreeText: 'A closed list (the contract).' },
  'incident_class_history.site_authority_area': { notFreeText: 'A closed list (the service).' },
  'incident_class_history.site_emirate': { notFreeText: 'A closed list (the contract).' },
  'incident_class_history.class_after': { notFreeText: 'A closed list (CHECK constraint).' },
  'incident_class_history.class_before': { notFreeText: 'A closed list (CHECK constraint).' },
  'incident_class_history.reason': {
    guardedBy: 'IncidentClassifyService.classify: MoneyGuard.checkAll',
  },
  'incidents.class': { notFreeText: 'A closed list (CHECK constraint).' },
  'incidents.occurrence_type': { notFreeText: 'A closed list (CHECK constraint).' },
  'incidents.potential_severity': { notFreeText: 'A closed list (CHECK constraint).' },
  'incidents.ref': { notFreeText: 'A number the numbering service made.' },
  'incidents.reported_kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'incidents.reported_on_behalf_of': {
    guardedBy: 'IncidentReportService.report: MoneyGuard.checkAll',
  },
  'incidents.shared_summary': { guardedBy: 'IncidentReportService.report: MoneyGuard.checkAll' },
  'incidents.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'incidents.summary': { guardedBy: 'IncidentReportService.report: MoneyGuard.checkAll' },
  'incidents.summary_language': { notFreeText: 'A closed list (CHECK constraint).' },
  'incidents.void_reason': { guardedBy: 'IncidentService void: MoneyGuard.checkAll' },
  'ncr_cost_deciders.path': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncr_responses.capa_ref': { notFreeText: 'Allocated by the numbering service.' },
  'ncr_responses.corrective_action': {
    guardedBy: 'NcrResponseService.respond: MoneyGuard.checkAll',
  },
  'ncr_responses.decision': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncr_responses.decision_comment': {
    guardedBy: 'WorkflowEngineService decision comment: MoneyGuard.checkAll',
  },
  'ncr_responses.lang': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncr_responses.preventive_action': {
    guardedBy: 'NcrResponseService.respond: MoneyGuard.checkAll',
  },
  'ncr_responses.proposed_disposition': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncr_responses.root_cause_category': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncr_responses.root_cause_narrative': {
    guardedBy: 'NcrResponseService.respond: MoneyGuard.checkAll',
  },
  'ncrs.category': { guardedBy: 'NcrDraftService create and edit: MoneyGuard.checkAll' },
  'ncrs.cost_state': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncrs.description': { guardedBy: 'NcrDraftService create and edit: MoneyGuard.checkAll' },
  'ncrs.discipline_code': { notFreeText: 'A trade code of at most 32 letters, digits, _ and -.' },
  'ncrs.disposition': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncrs.effectiveness_note': {
    guardedBy: 'NcrCloseService.checkEffectiveness: MoneyGuard.checkAll',
  },
  'ncrs.lang': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncrs.no_contract_basis': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncrs.no_contract_reason': {
    guardedBy: 'NcrCostService.decideWithoutContract: MoneyGuard.checkAll',
  },
  'ncrs.rectification_note': { guardedBy: 'NcrResponseService.rectified: MoneyGuard.checkAll' },
  'ncrs.ref': { notFreeText: 'Allocated by the numbering service.' },
  'ncrs.severity': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncrs.source_kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncrs.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'ncrs.void_reason': { guardedBy: 'NcrDraftService.withdraw: MoneyGuard.checkAll' },
  'inspection_attempts.lang': { notFreeText: 'A closed list (CHECK constraint).' },
  'inspection_attempts.notes': {
    guardedBy: 'InspectionService create and edit: MoneyGuard.checkAll',
  },
  'inspection_attempts.result': { notFreeText: 'A closed list (CHECK constraint).' },
  'inspection_attempts.result_comment': {
    guardedBy: 'WorkflowEngineService decision comment: MoneyGuard.checkAll',
  },
  'inspection_attempts.sent_no_itp_reason': {
    guardedBy: 'A copy of inspection_requests.no_itp_reason, taken at the send.',
  },
  'inspection_attempts.returned_reason': {
    guardedBy: 'WorkflowEngineService decision comment: MoneyGuard.checkAll',
  },
  'inspection_checklist_items.inspector_answer': {
    notFreeText: 'A closed list (CHECK constraint).',
  },
  'inspection_checklist_items.inspector_comment': {
    guardedBy: 'InspectionService checklist: MoneyGuard.checkAll',
  },
  'inspection_checklist_items.inspector_na_reason': {
    guardedBy: 'InspectionService checklist: MoneyGuard.checkAll',
  },
  'inspection_checklist_items.item_key': { notFreeText: 'Copied from the checklist template.' },
  'inspection_checklist_items.requester_answer': {
    notFreeText: 'A closed list (CHECK constraint).',
  },
  'inspection_checklist_items.requester_na_reason': {
    guardedBy: 'InspectionService checklist: MoneyGuard.checkAll',
  },
  'inspection_checklist_items.text_ar': { notFreeText: 'Copied from the checklist template.' },
  'inspection_checklist_items.text_en': { notFreeText: 'Copied from the checklist template.' },
  'inspection_requests.discipline_code': { notFreeText: 'A short code the request schema checks.' },
  'inspection_requests.no_itp_reason': {
    guardedBy: 'InspectionService create and edit: MoneyGuard.checkAll',
  },
  'inspection_requests.ref': { notFreeText: 'A number the numbering service made.' },
  'inspection_requests.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'inspection_slots.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'wir_comment_actions.lang': { notFreeText: 'A closed list (CHECK constraint).' },
  'wir_comment_actions.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'wir_comment_actions.text': {
    guardedBy: 'InspectionService comment actions: MoneyGuard.checkAll',
  },
  'responsibility_rows.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'review_comments.body': { guardedBy: 'MarkupService comments: MoneyGuard.checkAll' },
  'review_comments.lang': { notFreeText: 'A closed list the request schema checks.' },
  'submittal_precheck_results.check_key': { notFreeText: 'A closed list (CHECK constraint).' },
  'submittal_precheck_results.result': { notFreeText: 'A closed list (CHECK constraint).' },
  'submittal_precheck_results.severity': { notFreeText: 'A closed list (CHECK constraint).' },
  'submittal_precheck_results.run_kind': { notFreeText: 'A closed list the server sets.' },
  'submittal_precheck_results.detail_code': { notFreeText: 'A closed list the server sets.' },
  'submittal_precheck_results.file_sha256': { notFreeText: 'A hash the server computed.' },
  'submittal_precheck_results.sheet_ref': { notFreeText: 'A page number the server counts.' },
  'submittal_precheck_results.found_value': {
    notFreeText: 'a revision marking or the file name, which createUploadSchema.filename guards',
  },
  'submittal_precheck_results.expected_value': {
    guardedBy: 'fileNameParamsSchema (moneyFreeText), or field names and markings of ours',
  },
  'submittal_point_answers.body': { guardedBy: 'CloseoutService answers: MoneyGuard.checkAll' },
  'submittal_point_answers.response': { notFreeText: 'A closed list (CHECK constraint).' },
  'submittal_point_verdicts.note': {
    notFreeText: 'Copied by the seal from the draft, which the guard has read.',
  },
  'submittal_point_verdicts.verdict': { notFreeText: 'A closed list (CHECK constraint).' },
  'submittal_files.role': { notFreeText: 'A closed list (CHECK constraint).' },
  'submittal_review_steps.code_letter': {
    notFreeText: 'One to three capitals or digits (CHECK constraint).',
  },
  'submittal_review_steps.step_key': {
    notFreeText: 'A step key of the pinned template, written by the engine hook.',
  },
  'submittal_revisions.country_of_origin': {
    notFreeText: 'Two capital letters (CHECK constraint).',
  },
  'submittal_revisions.discipline_code': {
    notFreeText: 'A short code of capitals and digits (CHECK constraint).',
  },
  'submittal_revisions.drawing_ref': { guardedBy: 'createSubmittalRequestSchema.drawingRef' },
  'submittal_revisions.sample_description': {
    guardedBy: 'createSubmittalRequestSchema.sampleDescription',
  },
  'submittal_revisions.spec_section': { guardedBy: 'createSubmittalRequestSchema.specSection' },
  'submittal_revisions.state': { notFreeText: 'A closed list (CHECK constraint).' },
  'submittal_revisions.title_ar': { guardedBy: 'createSubmittalRequestSchema.titleAr' },
  'rfi_entries.body': { guardedBy: 'rfiTextRequestSchema.body and answerRfiRequestSchema.body' },
  'rfi_entries.kind': { notFreeText: 'CHECK list' },
  'rfi_entries.lang': { notFreeText: 'CHECK list' },
  'rfis.blocked_description': { guardedBy: 'createRfiRequestSchema.blockedDescription' },
  'rfis.discipline_code': { notFreeText: 'a discipline code (CHECK constraint)' },
  'rfis.lang': { notFreeText: 'CHECK list' },
  'rfis.drawing_ref': { guardedBy: 'createRfiRequestSchema.drawingRef' },
  'rfis.place': { guardedBy: 'createRfiRequestSchema.place' },
  'rfis.spec_section': { guardedBy: 'createRfiRequestSchema.specSection' },
  'rfis.question': { guardedBy: 'createRfiRequestSchema.question' },
  'rfis.ref': { notFreeText: 'issued by NumberingService' },
  'rfis.state': { notFreeText: 'CHECK list' },
  'rfis.subject': { guardedBy: 'createRfiRequestSchema.subject' },
  'rfis.void_reason': { guardedBy: 'voidRfiRequestSchema.reason' },
  'spec_sections.division': { guardedBy: 'createSpecSectionRequestSchema.division' },
  'spec_sections.section_no': { guardedBy: 'createSpecSectionRequestSchema.sectionNo' },
  'spec_sections.source': { notFreeText: 'A closed list (CHECK constraint).' },
  'spec_sections.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'spec_sections.title_ar': { guardedBy: 'createSpecSectionRequestSchema.titleAr' },
  'spec_sections.title_en': { guardedBy: 'createSpecSectionRequestSchema.titleEn' },
  'submittal_revisions.title_en': { guardedBy: 'createSubmittalRequestSchema.titleEn' },
  'submittals.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'submittals.ref': { notFreeText: 'Formatted by the numbering service, then write-once.' },
  'tenders.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'tenders.ref': { notFreeText: 'issued by NumberingService' },
  'tenders.scope_label': { guardedBy: 'TenderService.create and change: MoneyGuard.checkAll' },
  'tenders.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'tenders.title_ar': { guardedBy: 'TenderService.create and change: MoneyGuard.checkAll' },
  'tenders.title_en': { guardedBy: 'TenderService.create and change: MoneyGuard.checkAll' },
  'record_number_counter.scope_key': {
    notFreeText: 'Built by the numbering service from validated codes.',
  },
  'record_number_issue.number': {
    notFreeText: 'Formatted by the numbering service from a guarded pattern and validated codes.',
  },
  'record_number_issue.series': { notFreeText: 'A closed series code, A-Z and digits.' },
  'record_numbering_scheme.pattern': { guardedBy: 'setSchemeRequestSchema.pattern' },
  'record_numbering_scheme.reason': { guardedBy: 'setSchemeRequestSchema.reason' },
  'record_numbering_scheme.sequence_scope': { notFreeText: 'A closed list (CHECK constraint).' },
  'record_numbering_scheme.series': { notFreeText: 'A closed series code, A-Z and digits.' },
  'grt_signature_challenge.context': {
    notFreeText: 'Workflow ids and keys given by the record module.',
  },
  'grt_signature_challenge.intent_code': {
    notFreeText: 'An intent code from the registry in code.',
  },
  'grt_signature_challenge.record_type': {
    notFreeText: 'A record type a module registered in code.',
  },
  'grt_signature_challenge.sid_hash': { notFreeText: 'A hash the server computes.' },
  'grt_signature_challenge.subject_sha256': { notFreeText: 'A hash the server computes.' },
  'grt_signature_event.acr': { notFreeText: 'A closed list (CHECK constraint).' },
  'grt_signature_event.evidence_sha256': { notFreeText: 'A hash the server computes.' },
  'grt_signature_event.intent_code': { notFreeText: 'An intent code from the registry in code.' },
  'grt_signature_event.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'grt_signature_event.level': { notFreeText: 'A closed list (CHECK constraint).' },
  'grt_signature_event.mark_kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'grt_signature_event.mark_sha256': { notFreeText: 'A hash the server computes.' },
  'grt_signature_event.prev_evidence_sha256': { notFreeText: 'A hash the server computes.' },
  'grt_signature_event.record_type': { notFreeText: 'A record type a module registered in code.' },
  'grt_signature_event.role_key': {
    notFreeText: 'Set by the server from the session, its seat or its key.',
  },
  'grt_signature_event.seal_kid': {
    notFreeText: 'Set by the server from the session, its seat or its key.',
  },
  'grt_signature_event.statement_sha256': { notFreeText: 'A hash the server computes.' },
  'grt_signature_supersession.record_type': {
    notFreeText: 'A record type a module registered in code.',
  },
  'grt_signed_subject.attachment_manifest': {
    notFreeText: 'File ids, hashes and role keys given by the record module.',
  },
  'grt_signed_subject.record_type': { notFreeText: 'A record type a module registered in code.' },
  'grt_signed_subject.snapshot_sha256': { notFreeText: 'A hash the server computes.' },
  'signature_challenge.context': {
    notFreeText: 'Workflow ids and keys given by the record module.',
  },
  'signature_challenge.intent_code': {
    notFreeText: 'An intent code from the registry in code.',
  },
  'signature_challenge.record_type': {
    notFreeText: 'A record type a module registered in code.',
  },
  'signature_challenge.sid_hash': { notFreeText: 'A hash the server computes.' },
  'signature_challenge.subject_sha256': { notFreeText: 'A hash the server computes.' },
  'signature_event.acr': { notFreeText: 'A closed list (CHECK constraint).' },
  'signature_event.evidence_sha256': { notFreeText: 'A hash the server computes.' },
  'signature_event.intent_code': { notFreeText: 'An intent code from the registry in code.' },
  'signature_event.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'signature_event.level': { notFreeText: 'A closed list (CHECK constraint).' },
  'signature_event.mark_kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'signature_event.mark_sha256': { notFreeText: 'A hash the server computes.' },
  'signature_event.prev_evidence_sha256': { notFreeText: 'A hash the server computes.' },
  'signature_event.record_type': { notFreeText: 'A record type a module registered in code.' },
  'signature_event.role_key': {
    notFreeText: 'Set by the server from the session, its seat or its key.',
  },
  'signature_event.seal_kid': {
    notFreeText: 'Set by the server from the session, its seat or its key.',
  },
  'signature_event.statement_sha256': { notFreeText: 'A hash the server computes.' },
  'signature_supersession.record_type': {
    notFreeText: 'A record type a module registered in code.',
  },
  'signed_subject.attachment_manifest': {
    notFreeText: 'File ids, hashes and role keys given by the record module.',
  },
  'signed_subject.record_type': { notFreeText: 'A record type a module registered in code.' },
  'signed_subject.snapshot_sha256': { notFreeText: 'A hash the server computes.' },
  'grt_workflow_instance.prior_actors': {
    notFreeText: 'Step keys and user ids, written once by the engine from earlier decisions.',
  },
  'workflow_decision.comment': { guardedBy: 'WorkflowEngineService.decide (moneyGuard)' },
  // Holds the reason a person typed; the rest of each entry is ids and a time.
  'workflow_step.reassignments': { guardedBy: 'WorkflowEngineService.reassign (moneyGuard)' },
  'grt_workflow_step.reassignments': { guardedBy: 'WorkflowEngineService.reassign (moneyGuard)' },
  'grt_workflow_decision.comment': { guardedBy: 'WorkflowEngineService.decide (moneyGuard)' },
  'workflow_instance.prior_actors': {
    notFreeText: 'Step keys and user ids, written once by the engine from earlier decisions.',
  },
  'grt_workflow_timer.kind': { notFreeText: 'One of a closed list, written by the engine.' },
  'grt_workflow_timer.record_type': { notFreeText: 'A record type a module registered in code.' },
  'workflow_timer.record_type': { notFreeText: 'Copied from the instance by the database.' },
  'grt_workflow_timer.status': { notFreeText: 'One of a closed list, written by the engine.' },
  'workflow_timer_attempt.last_error_code': {
    notFreeText: 'One of a closed list, written by the engine.',
  },
  'meeting_action_events.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_action_events.note': {
    guardedBy:
      'the action command schemas (@pm/contracts), field note; nothing writes it before M06-4a',
  },
  'meeting_actions.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_actions.ref': { notFreeText: 'Built by the numbering service from the series code.' },
  'meeting_actions.assignee_name': { notFreeText: 'Copied from the user record at issue.' },
  'meeting_actions.text_en': {
    guardedBy:
      'MinutesService.issue: copied from the draft, saved through putMinutesDraftRequestSchema (@pm/contracts)',
  },
  'meeting_actions.text_ar': {
    guardedBy:
      'MinutesService.issue: copied from the draft, saved through putMinutesDraftRequestSchema (@pm/contracts)',
  },
  'meeting_minute_items.text_en': {
    guardedBy:
      'MinutesService.issue: copied from the draft, saved through putMinutesDraftRequestSchema (@pm/contracts)',
  },
  'meeting_minute_items.text_ar': {
    guardedBy:
      'MinutesService.issue: copied from the draft, saved through putMinutesDraftRequestSchema (@pm/contracts)',
  },
  'meeting_minute_attendees.attendance': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_minute_attendees.person_name': { notFreeText: 'Copied from the user record at issue.' },
  'meeting_minute_no_copies.reason': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_minute_items.decided_by_party_class': {
    notFreeText: 'A closed list (CHECK constraint).',
  },
  'meeting_minute_items.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_minute_items.visibility': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_minutes.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_minutes.meeting_ref': {
    notFreeText: 'Copied from the meeting, built by the numbering service.',
  },
  'meeting_minutes.title_en': {
    guardedBy: 'createMeetingSeriesRequestSchema (@pm/contracts), field titleEn, copied at issue',
  },
  'meeting_minutes.title_ar': {
    guardedBy: 'createMeetingSeriesRequestSchema (@pm/contracts), field titleAr, copied at issue',
  },
  'agenda_items.source': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_attendees.attendance': { notFreeText: 'A closed list (CHECK constraint).' },
  'attendance_ingest_rejected.direction': { notFreeText: 'A closed list (CHECK constraint).' },
  'attendance_ingest_rejected.list_state': { notFreeText: 'A closed list (CHECK constraint).' },
  'attendance_ingest_rejected.verification_method': {
    notFreeText: 'A closed list (CHECK constraint).',
  },
  'attendance_ingest_rejected.rejection_code': { notFreeText: 'A closed list (CHECK constraint).' },
  'attendance_ingest_rejected.worker_ref': {
    notFreeText: 'An opaque worker reference a device reports (CHECK pattern, no spaces).',
  },
  'attendance_ingest_rejected.device_time_as_sent': {
    notFreeText: 'A date and time as a device wrote it (CHECK pattern).',
  },
  'meeting_attendees.record_type': { notFreeText: 'A closed list (CHECK constraint).' },
  'agenda_items.record_type': { notFreeText: 'Always `meeting` (CHECK constraint).' },
  'meeting_series.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_series.type': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_series_invitees.record_type': { notFreeText: 'A closed list (CHECK constraint).' },
  'meetings.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'agenda_items.title_en': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field titleEn',
  },
  'agenda_items.title_ar': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field titleAr',
  },
  'meeting_series.title_en': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field titleEn',
  },
  'meeting_series.title_ar': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field titleAr',
  },
  'meeting_series.venue_text': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field venueText',
  },
  'meeting_series.online_link': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field onlineLink',
  },
  'meeting_series.code': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field code',
  },
  'meeting_series.recurrence_rrule': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field recurrenceRrule',
  },
  'meeting_series_invitees.role_label': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field roleLabel',
  },
  'meeting_attendees.role_label': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field roleLabel',
  },
  'meeting_series.end_reason': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field reason',
  },
  'meetings.cancel_reason': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field reason',
  },
  'meetings.venue_text': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field venueText',
  },
  'meetings.online_link': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field onlineLink',
  },
  'meeting_series.numbering_prefix': { notFreeText: 'Random counter key made by the server.' },
  'meetings.ref': { notFreeText: 'Built by the numbering service from the series code.' },
  'site_weather_entries.events': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_weather_entries.reason': {
    guardedBy: 'putWeatherEntryRequestSchema (@pm/contracts), field reason',
  },
  'site_weather_entries.time_zone': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_project_settings.dsr_granularity': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_project_settings.time_zone': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_project_settings.weather_provider_key': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_project_settings.weather_station_id': {
    guardedBy: 'updateSiteSettingsRequestSchema (@pm/contracts), field weatherStationId',
  },
  'weather_observations.events': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'weather_observations.heat_index_formula_version': {
    notFreeText: "Written only from a weather provider's reading; no person types it.",
  },
  'weather_observations.raw_payload_hash': {
    notFreeText: 'A SHA-256 in hex, which the table check enforces.',
  },
  'weather_observations.source': {
    notFreeText: "The adapter's own key.",
  },
  'weather_observations.station_id': {
    notFreeText: "Written only from a weather provider's reading; no person types it.",
  },
  'weather_observations.time_zone': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'baseline_set_items.file_sha256': { notFreeText: 'A hash copied from the revision.' },
  'baseline_set_items.revision_code': { notFreeText: 'Copied from the numbered revision.' },
  'baseline_set_items.sheet_ref': { guardedBy: 'createRevisionRequestSchema.sheetNumber' },
  'review_routing_rules.discipline_code': {
    guardedBy: 'routingRuleChangeSchema.disciplineCode',
  },
  'baseline_sets.approval_reference': {
    guardedBy: 'createBaselineSetSchema.authority.approvalReference',
  },
  'baseline_sets.authority_key': { guardedBy: 'createBaselineSetSchema.authority.authorityKey' },
  'baseline_sets.discipline_code': { guardedBy: 'createBaselineSetSchema.disciplineCode' },
  'baseline_sets.kind': { notFreeText: 'A closed list (CHECK constraint).' },
  'baseline_sets.name': { guardedBy: 'createBaselineSetSchema.name' },
  'baseline_sets.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'review_comments.deviation_ref': { notFreeText: 'An id the register of deviations answers.' },
  'review_comments.deviation_severity': { notFreeText: 'A closed list (CHECK constraint).' },
  'review_comments.spec_section_ref': { guardedBy: 'deviationFlagSchema.specSectionRef' },
  'drawings.discipline_code': { guardedBy: 'createDrawingRequestSchema.disciplineCode' },
  'drawings.drawing_type': { notFreeText: 'A closed list (CHECK constraint).' },
  'drawings.phase': { guardedBy: 'createDrawingRequestSchema.phase' },
  'drawings.ref': {
    notFreeText: 'Issued by NumberingService; the database refuses any other value.',
  },
  'drawings.revision_phase': { notFreeText: 'A closed list (CHECK constraint).' },
  'drawings.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'drawings.title_ar': { guardedBy: 'createDrawingRequestSchema.titleAr' },
  'drawings.title_en': { guardedBy: 'createDrawingRequestSchema.titleEn' },
  'drawing_revisions.archive_reason': { notFreeText: 'A closed list (CHECK constraint).' },
  'drawing_revisions.code': { notFreeText: 'Generated from the revision sequence.' },
  'drawing_revisions.container': { notFreeText: 'A closed list (CHECK constraint).' },
  'drawing_revisions.file_sha256': { notFreeText: 'Copied from the stored attachment.' },
  'drawing_revisions.reason_for_issue': { guardedBy: 'createRevisionRequestSchema.reasonForIssue' },
  'drawing_revisions.sheet_number': { guardedBy: 'createRevisionRequestSchema.sheetNumber' },
  'drawing_revisions.sheet_revision': { guardedBy: 'createRevisionRequestSchema.sheetRevision' },
  'drawing_revisions.status_code': { guardedBy: 'createRevisionRequestSchema.statusCode' },
  'deviation_owner_rules.reserved_severities': {
    notFreeText: 'a list of severities (CHECK constraint), copied from the policy by trigger',
  },
  'deviations.category': { notFreeText: 'CHECK list' },
  'deviations.conditions': {
    notFreeText: 'nothing writes it: the insert trigger keeps it NULL, no UPDATE grant',
  },
  'deviations.contract_kind': { notFreeText: 'CHECK keeps it main' },
  'deviations.decision': { notFreeText: 'CHECK list' },
  'deviations.description': { guardedBy: 'DeviationService.create and edit: MoneyGuard.checkAll' },
  'deviations.discipline_code': {
    guardedBy: 'DeviationService.create and edit: MoneyGuard.checkAll',
  },
  'deviations.end_reason': { guardedBy: 'DeviationService.end: MoneyGuard.checkAll' },
  'deviations.lang': { notFreeText: 'CHECK list' },
  'deviations.no_adjustment_reason': {
    notFreeText: 'nothing writes it: the insert trigger keeps it NULL, no UPDATE grant',
  },
  'deviations.ref': { notFreeText: 'issued by NumberingService' },
  'deviations.severity': { notFreeText: 'CHECK list' },
  'deviations.source_kind': { notFreeText: 'CHECK list' },
  'deviations.spec_section_ref': {
    guardedBy: 'DeviationService.create and edit: MoneyGuard.checkAll',
  },
  'deviations.status': { notFreeText: 'CHECK list' },
  'deviations.title_ar': { guardedBy: 'DeviationService.create and edit: MoneyGuard.checkAll' },
  'deviations.title_en': { guardedBy: 'DeviationService.create and edit: MoneyGuard.checkAll' },
  'variations.cause': { notFreeText: 'CHECK list' },
  'variations.contract_kind': { notFreeText: 'CHECK keeps it main' },
  'variations.discipline_code': {
    guardedBy: 'VariationService.create and edit: MoneyGuard.checkAll',
  },
  'variations.description': { guardedBy: 'VariationService.create and edit: MoneyGuard.checkAll' },
  'variations.early_warning_served_to': { notFreeText: 'CHECK list' },
  'variations.lang': { notFreeText: 'CHECK list' },
  'variations.origin': { notFreeText: 'CHECK list' },
  'variations.ref': { notFreeText: 'issued by NumberingService' },
  'variations.status': { notFreeText: 'CHECK list' },
  'variations.title_ar': { guardedBy: 'VariationService.create and edit: MoneyGuard.checkAll' },
  'variations.title_en': { guardedBy: 'VariationService.create and edit: MoneyGuard.checkAll' },
};

/**
 * Columns that existed before this rule and are not yet declared. This list only shrinks: a
 * slice that owns a column declares it and removes it here. Never add to it.
 */
export const UNDECLARED_PENDING: readonly string[] = [
  'attendance_device_credentials.sealing_key_id',
  'attendance_device_credentials.state',
  'attendance_devices.credential_class',
  'attendance_devices.enrol_fingerprint',
  'attendance_devices.kind',
  'attendance_devices.mode',
  'attendance_devices.name',
  'attendance_devices.revoke_reason',
  'attendance_devices.status',
  'attendance_devices.suspend_reason',
  'attendance_ingest.direction',
  'attendance_ingest.list_state',
  'attendance_ingest.verification_method',
  'attendance_ingest.worker_ref',
  'authority_requirements.applicability',
  'authority_requirements.applicability_reason',
  'authority_requirements.applies_when',
  'authority_requirements.authority_key',
  'authority_requirements.decision',
  'authority_requirements.depends_on_keys',
  'authority_requirements.evidence_kind',
  'authority_requirements.gate_key',
  'authority_requirements.kind',
  'authority_requirements.obtained_by_party_type',
  'authority_requirements.obtained_by_reason',
  'authority_requirements.origin',
  'authority_requirements.pack_content_hash',
  'authority_requirements.pack_id',
  'authority_requirements.pack_version',
  'authority_requirements.ref',
  'authority_requirements.requirement_key',
  'authority_requirements.rule_status',
  'authority_requirements.service_key',
  'authority_requirements.stage',
  'authority_requirements.title_ar',
  'authority_requirements.title_en',
  'grt_workflow_decision.outcome',
  'grt_workflow_decision.record_type',
  'grt_workflow_decision.step_key',
  'grt_workflow_instance.close_outcome',
  'grt_workflow_instance.close_reason_code',
  'grt_workflow_instance.closed_by',
  'grt_workflow_instance.decisive_outcome',
  'grt_workflow_instance.extra_constraints',
  'grt_workflow_instance.facts_public',
  'grt_workflow_instance.plan',
  'grt_workflow_instance.record_type',
  'grt_workflow_instance.status',
  'grt_workflow_instance.submitter_ids',
  'grt_workflow_instance.template_key',
  'grt_workflow_step.candidates',
  'grt_workflow_step.outcome',
  'grt_workflow_step.record_type',
  'grt_workflow_step.status',
  'grt_workflow_step.step_key',
  'record_number_counter.series',
  'workflow_decision.outcome',
  'workflow_decision.step_key',
  'workflow_instance.close_outcome',
  'workflow_instance.close_reason_code',
  'workflow_instance.closed_by',
  'workflow_instance.decisive_outcome',
  'workflow_instance.extra_constraints',
  'workflow_instance.facts_public',
  'workflow_instance.plan',
  'workflow_instance.record_type',
  'workflow_instance.status',
  'workflow_instance.submitter_ids',
  'workflow_instance.template_key',
  'workflow_step.candidates',
  'workflow_step.outcome',
  'workflow_step.status',
  'workflow_step.step_key',
  'workflow_timer.kind',
  'workflow_timer.status',
];

const GUARDED_CLASSES: ReadonlySet<TableClass> = new Set(['WSH', 'GRT', 'TND']);

export interface TextColumnOptions {
  readonly schema?: string;
  readonly tableClasses?: Readonly<Record<string, TableClass>>;
}

/** The `table.column` names of every text or JSON column that `pm_app` can insert or update. */
export async function findWritableTextColumns(
  pool: Pool,
  options: TextColumnOptions = {},
): Promise<readonly string[]> {
  const tableClasses = options.tableClasses ?? TABLE_CLASSES;
  const { rows } = await pool.query<{ table_name: string; column_name: string }>(
    `select c.relname as table_name, a.attname as column_name
       from pg_attribute a
       join pg_class c on c.oid = a.attrelid and c.relkind in ('r', 'p') and not c.relispartition
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = $1
       join pg_type t on t.oid = a.atttypid
       left join pg_type element on element.oid = t.typelem and t.typcategory = 'A'
      where a.attnum > 0 and not a.attisdropped
        and (t.typcategory = 'S' or t.typname in ('json', 'jsonb')
             or element.typcategory = 'S' or element.typname in ('json', 'jsonb'))
        and (has_column_privilege('pm_app', c.oid, a.attnum, 'INSERT')
             or has_column_privilege('pm_app', c.oid, a.attnum, 'UPDATE'))
      order by 1, 2`,
    [options.schema ?? 'public'],
  );
  return rows
    .filter((row) => {
      const tableClass = tableClasses[row.table_name];
      return tableClass !== undefined && GUARDED_CLASSES.has(tableClass);
    })
    .map((row) => `${row.table_name}.${row.column_name}`);
}
