import type { RlsPolicyAllowlist } from './rls-fitness.js';

/**
 * Policies that are deliberately not tenant-scoped, each bound to the exact roles and
 * command it was reviewed for (a different role or command is checked normally).
 * Adding an entry is a security decision.
 */
export const RLS_POLICY_ALLOWLIST: RlsPolicyAllowlist = {
  'public.tenants.installation_count': {
    roles: ['pm_installation_definer'],
    command: 'SELECT',
    reason:
      'L-059: the NOLOGIN owner of the installation functions counts every tenant, which no tenant predicate can do. Its functions return no id and no name. Mutation-tested in installation.integration.test.ts.',
  },
  'public.audit_event.private_rows': {
    roles: ['pm_app'],
    command: 'SELECT',
    reason:
      'docs/design/audit-private-rows.md: a RESTRICTIVE policy that ANDs with tenant_isolation_select; a row with an owner is read only by that company until its release key is released. Mutation-tested in tendering-audit-secrecy.integration.test.ts.',
  },
  'public.person_data_key.prv_owner_org': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'L61-PEOPLE: a RESTRICTIVE policy that ANDs with tenant_isolation; a key is visible only to the organisation that holds the person. No OR. Mutation-tested in person-data-key-holder.integration.test.ts.',
  },
  'public.workflow_instance.submitter_definer_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'ADR-0015 D5: workflow_instance_submitters reads who sent an instance as the NOLOGIN definer role pm_workflow_definer; SELECT only, tenant and project from the transaction, five id columns granted.',
  },
  'public.grt_workflow_instance.submitter_definer_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'ADR-0015 D5: workflow_instance_submitters reads who sent an instance as the NOLOGIN definer role pm_workflow_definer; SELECT only, tenant and project from the transaction, five id columns granted.',
  },
  'public.wbs_progress_config.installation_definer_scope': {
    roles: ['pm_provisioning_definer'],
    command: 'ALL',
    reason:
      'P-INSTALL structure import: installation_set_work_package_company writes as the NOLOGIN role pm_provisioning_definer; tenant and project of the transaction only. Mutation-tested in import-structure.integration.test.ts.',
  },
  'public.progress_entry.installation_definer_read': {
    roles: ['pm_provisioning_definer'],
    command: 'SELECT',
    reason:
      'P-INSTALL structure import: the same function asks whether work has progress on it; SELECT only, tenant and project of the transaction.',
  },
  'public.record_party_grant.grant_definer_select': {
    roles: ['pm_grant_definer'],
    command: 'SELECT',
    reason:
      'Leader ruling section 3: the NOLOGIN definer role pm_grant_definer reads the grant store inside grant_record_access and revoke_record_access; the policy is tenant and project only and the role has no other table access.',
  },
  'public.record_party_grant.grant_definer_insert': {
    roles: ['pm_grant_definer'],
    command: 'INSERT',
    reason:
      'Leader ruling section 3: grant_record_access writes grants as pm_grant_definer; WITH CHECK is tenant and project only, so the function cannot write into another tenant or project.',
  },
  'public.record_party_grant.grant_definer_delete': {
    roles: ['pm_grant_definer'],
    command: 'DELETE',
    reason:
      'Leader ruling section 3: revoke_record_access removes grants as pm_grant_definer; USING is tenant and project only.',
  },
  'public.participants.grant_definer_select': {
    roles: ['pm_grant_definer'],
    command: 'SELECT',
    reason:
      'Leader ruling section 3: grant_record_access and revoke_record_access check the participation of the caller and of the grantee. SELECT on six columns, tenant and project only.',
  },
  'public.workflow_instance.definer_stuck_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'workflow_stuck_instances(): the NOLOGIN owner reads ids and states of one tenant, on the granted columns only.',
  },
  'public.grt_workflow_instance.definer_stuck_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'workflow_stuck_instances(): the NOLOGIN owner reads ids and states of one tenant, on the granted columns only.',
  },
  'public.con_workflow_instance.definer_stuck_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'workflow_stuck_instances(): the NOLOGIN owner reads ids and states of one tenant, on the granted columns only.',
  },
  'public.workflow_step.definer_stuck_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'workflow_stuck_instances(): the NOLOGIN owner reads ids and states of one tenant, on the granted columns only.',
  },
  'public.grt_workflow_step.definer_stuck_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'workflow_stuck_instances(): the NOLOGIN owner reads ids and states of one tenant, on the granted columns only.',
  },
  'public.con_workflow_step.definer_stuck_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'workflow_stuck_instances(): the NOLOGIN owner reads ids and states of one tenant, on the granted columns only.',
  },
  'public.record_party_grant.workflow_definer_select': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'The work-item functions check that the calling company holds the record of a step. SELECT on five columns, tenant and project only.',
  },
  'public.participants.workflow_definer_scope': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'Leader ruling section 3: the work-item functions check the participation behind a contract appointment. SELECT only, tenant and project.',
  },
  'public.outbox_event.relay_select': {
    roles: ['pm_relay'],
    command: 'SELECT',
    reason:
      'ADR-0013 D2: the relay role pm_relay reads every tenant outbox row to publish it; its only other table is inbox_event, for retention.',
  },
  'public.outbox_event.relay_purge': {
    roles: ['pm_relay'],
    command: 'DELETE',
    reason:
      'ADR-0013 D1 and D7: retention. The relay deletes rows of every tenant published more than 3 days ago, never an unpublished one.',
  },
  'public.inbox_event.relay_retention_select': {
    roles: ['pm_relay'],
    command: 'SELECT',
    reason:
      'ADR-0013 D4 and D7: retention. The relay sees only rows processed more than 35 days ago, in every tenant; a DELETE needs the SELECT.',
  },
  'public.inbox_event.relay_retention_delete': {
    roles: ['pm_relay'],
    command: 'DELETE',
    reason:
      'ADR-0013 D4 and D7: retention. The relay deletes only rows processed more than 35 days ago.',
  },
  'public.attachments.sweeper_select': {
    roles: ['pm_attachment_sweeper'],
    command: 'SELECT',
    reason:
      'ADR-0007 slice 2: the abandoned-upload sweeper reads pending uploads of every tenant to clean them up; its SELECT grant covers seven bookkeeping columns, never a filename or content type, and it holds no privilege on any other table.',
  },
  'public.attachments.sweeper_update': {
    roles: ['pm_attachment_sweeper'],
    command: 'UPDATE',
    reason:
      'ADR-0007 slice 2: the sweeper may only move a pending upload to deleted (WITH CHECK status = deleted); its UPDATE grant covers status, updated_at and row_version only.',
  },
  'public.grt_attachments.sweeper_select': {
    roles: ['pm_attachment_sweeper'],
    command: 'SELECT',
    reason:
      'RULINGS section 6: the same sweeper reads pending uploads of grant-protected files, bookkeeping columns only, never a filename or content type.',
  },
  'public.grt_attachments.sweeper_update': {
    roles: ['pm_attachment_sweeper'],
    command: 'UPDATE',
    reason:
      'RULINGS section 6: the sweeper may only move a pending upload of a grant-protected file to deleted.',
  },
  'public.outbox_event.relay_update': {
    roles: ['pm_relay'],
    command: 'UPDATE',
    reason:
      'ADR-0013 D2: the relay role pm_relay leases and marks rows; its UPDATE grant covers the five lease and publication columns only.',
  },
  'public.identity.identity_lookup': {
    roles: ['pm_identity'],
    command: 'SELECT',
    reason:
      'ADR-0011 D7 and ADR-0005 Amendment 1: an identity is global (one person, many tenants), so the table has no tenant column. Only the NOLOGIN definer role pm_identity, which owns the function identity_for_subject, is granted any access; pm_app has none.',
  },
  'public.identity.identity_create': {
    roles: ['pm_identity'],
    command: 'INSERT',
    reason:
      'ADR-0011 D7: an identity is global, so there is no tenant predicate. Only the NOLOGIN definer role pm_identity may insert, and only identity_for_invitation, which checks a live invitation first, does.',
  },
  'public.grt_workflow_instance.grt_record_grant': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0005 Amendment 2, class GRT: a RESTRICTIVE policy that ANDs with tenant_project_scope; the row is visible only to an organisation holding a record_party_grant on its record. No OR. Mutation-tested in workflow-rls.integration.test.ts.',
  },
  'public.grt_workflow_step.grt_record_grant': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0005 Amendment 2, class GRT: a RESTRICTIVE policy that ANDs with tenant_project_scope; the row is visible only to an organisation holding a record_party_grant on its record. No OR. Mutation-tested in workflow-rls.integration.test.ts.',
  },
  'public.grt_workflow_decision.grt_record_grant': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0005 Amendment 2, class GRT: a RESTRICTIVE policy that ANDs with tenant_project_scope; the row is visible only to an organisation holding a record_party_grant on its record. No OR. Mutation-tested in workflow-rls.integration.test.ts.',
  },
  'public.con_workflow_instance.con_contract_party': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0005 Amendment 4, class CON: a RESTRICTIVE policy that ANDs with tenant_project_scope; the row is visible only to participants on the contract. No OR. Mutation-tested in workflow-rls.integration.test.ts.',
  },
  'public.con_workflow_step.con_contract_party': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0005 Amendment 4, class CON: a RESTRICTIVE policy that ANDs with tenant_project_scope; the row is visible only to participants on the contract. No OR. Mutation-tested in workflow-rls.integration.test.ts.',
  },
  'public.con_workflow_decision.con_contract_party': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0005 Amendment 4, class CON: a RESTRICTIVE policy that ANDs with tenant_project_scope; the row is visible only to participants on the contract. No OR. Mutation-tested in workflow-rls.integration.test.ts.',
  },
  'public.work_item.prv_owner_org': {
    roles: ['pm_app'],
    command: 'SELECT',
    reason:
      'Class PRV: a work item is private to its owner organisation (ADR-0014 D4). RESTRICTIVE, ANDs with tenant_project_scope. Mutation-tested in workflow-rls.integration.test.ts.',
  },
  'public.con_work_item.con_contract_party': {
    roles: ['pm_app'],
    command: 'SELECT',
    reason:
      'Class CON: a work item of a commercial record is visible only to its owner organisation and only to contract participants. RESTRICTIVE, no OR. Mutation-tested in workflow-rls.integration.test.ts.',
  },
  'public.work_item.definer_scope': {
    roles: ['pm_workflow_definer'],
    command: 'ALL',
    reason:
      'Leader ruling R10: the NOLOGIN owner of the two work-item SECURITY DEFINER functions reaches only the transaction tenant and project; it cannot connect and holds no other privilege. Mutation-tested in workflow-work-item.integration.test.ts.',
  },
  'public.con_work_item.definer_scope': {
    roles: ['pm_workflow_definer'],
    command: 'ALL',
    reason:
      'Leader ruling R10: the NOLOGIN owner of the two work-item SECURITY DEFINER functions reaches only the transaction tenant and project; it cannot connect and holds no other privilege. Mutation-tested in workflow-work-item.integration.test.ts.',
  },
  'public.tenders.bidder_scope': {
    roles: ['pm_bidder'],
    command: 'SELECT',
    reason:
      'Tender design 4.2: an invited company reads the tender it is invited to, and nothing of another company. Tested in tendering-bidder-database.integration.test.ts.',
  },
  'public.tender_invitations.bidder_scope': {
    roles: ['pm_bidder'],
    command: 'SELECT',
    reason:
      'Tender design 4.2: an invited company reads the tender it is invited to, and nothing of another company. Tested in tendering-bidder-database.integration.test.ts.',
  },
  'public.tender_issues.bidder_scope': {
    roles: ['pm_bidder'],
    command: 'SELECT',
    reason:
      'Tender design 4.2: an invited company reads the tender it is invited to, and nothing of another company. Tested in tendering-bidder-database.integration.test.ts.',
  },
  'public.tender_criteria.bidder_scope': {
    roles: ['pm_bidder'],
    command: 'SELECT',
    reason:
      'Tender design 4.2: an invited company reads the tender it is invited to, and nothing of another company. Tested in tendering-bidder-database.integration.test.ts.',
  },
  'public.tender_boq_items.bidder_scope': {
    roles: ['pm_bidder'],
    command: 'SELECT',
    reason:
      'Tender design 4.2: an invited company reads the tender it is invited to, and nothing of another company. Tested in tendering-bidder-database.integration.test.ts.',
  },
  'public.tenders.tender_due_for_tick': {
    roles: ['pm_timer'],
    command: 'SELECT',
    reason:
      'Tender design 4.6: the closing job lists the ids of issued tenders past their deadline, and no other column but status and deadline. Tested in tendering-closing.integration.test.ts.',
  },
  'public.tender_invitations.seal_lapse_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 5.3: `close_due_tender()`, owned by this NOLOGIN role, reads the unanswered invitations of the one tender of the transaction.',
  },
  'public.tender_invitations.seal_lapse': {
    roles: ['pm_seal'],
    command: 'UPDATE',
    reason:
      'Tender design 5.3: `close_due_tender()` marks an unanswered invitation of that tender lapsed, and can write nothing else.',
  },
  'public.tenders.definer_read': {
    roles: ['pm_tender_party'],
    command: 'SELECT',
    reason:
      'RULINGS §3, tender design 7.2: the definer functions of the bidder routes read within the transaction tenant and choose their own rows.',
  },
  'public.tender_invitations.definer_read': {
    roles: ['pm_tender_party'],
    command: 'SELECT',
    reason:
      'RULINGS §3, tender design 7.2: the definer functions of the bidder routes read within the transaction tenant and choose their own rows.',
  },
  'public.tender_invitations.definer_write': {
    roles: ['pm_tender_party'],
    command: 'UPDATE',
    reason:
      "RULINGS §3, tender design 5.3: `answer_bidder_invitation` records an answer within the transaction tenant, on the caller company's own row.",
  },
  'public.bids.bidder_scope': {
    roles: ['pm_bidder'],
    command: 'SELECT',
    reason:
      "Tender design 4.5: an invited company reads its own bid and envelopes, never another company's. Tested in tendering-sealed-bid-database.integration.test.ts.",
  },
  'public.tender_party.seal_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.tender_openings.definer_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.tender_openings.definer_write': {
    roles: ['pm_seal'],
    command: 'UPDATE',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.tender_opening_confirmations.definer_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.bid_technical_answers.definer_insert': {
    roles: ['pm_seal'],
    command: 'INSERT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.bid_qualifications.definer_insert': {
    roles: ['pm_seal'],
    command: 'INSERT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.bid_boq_lines.definer_insert': {
    roles: ['pm_seal'],
    command: 'INSERT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.bid_securities.definer_insert': {
    roles: ['pm_seal'],
    command: 'INSERT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.tender_opening_entries.definer_insert': {
    roles: ['pm_seal'],
    command: 'INSERT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.tender_opening_entries_commercial.definer_insert': {
    roles: ['pm_seal'],
    command: 'INSERT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-opening-bids.integration.test.ts.',
  },
  'public.bids.definer_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.bids.definer_insert': {
    roles: ['pm_seal'],
    command: 'INSERT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.bids.definer_write': {
    roles: ['pm_seal'],
    command: 'UPDATE',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.bid_envelopes.bidder_scope': {
    roles: ['pm_bidder'],
    command: 'SELECT',
    reason:
      "Tender design 4.5: an invited company reads its own bid and envelopes, never another company's. Tested in tendering-sealed-bid-database.integration.test.ts.",
  },
  'public.bid_envelopes.definer_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.bid_envelopes.definer_insert': {
    roles: ['pm_seal'],
    command: 'INSERT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.bid_envelopes.definer_write': {
    roles: ['pm_seal'],
    command: 'UPDATE',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.tenders.seal_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.tender_invitations.seal_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.tender_issues.seal_read': {
    roles: ['pm_seal'],
    command: 'SELECT',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.tenders.seal_lock': {
    roles: ['pm_seal'],
    command: 'UPDATE',
    reason:
      'Tender design 4.5: the NOLOGIN owner of the sealing functions reaches one tender of the transaction, and no request switches to it. Tested in tendering-sealed-bid-database.integration.test.ts.',
  },
  'public.tender_party.definer_scope': {
    roles: ['pm_tender_party'],
    command: 'ALL',
    reason:
      'RULINGS §3, tender design 4.2: the NOLOGIN owner of the tender membership functions reaches only the transaction tenant and project. Mutation-tested in tendering.integration.test.ts.',
  },
  'public.contract.definer_scope': {
    roles: ['pm_contract_definer'],
    command: 'ALL',
    reason:
      'RULINGS §3 and §6: the NOLOGIN owner of the contract party functions reaches only the transaction tenant and project. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_party.definer_scope': {
    roles: ['pm_contract_definer'],
    command: 'ALL',
    reason:
      'RULINGS §3 and §6: the NOLOGIN owner of the contract party functions reaches only the transaction tenant and project. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_party_authority.definer_scope': {
    roles: ['pm_contract_definer'],
    command: 'ALL',
    reason:
      'RULINGS §3 and §6: the NOLOGIN owner of the contract party functions reaches only the transaction tenant and project. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_party_authority.con_contract_party': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0005 Amendment 4, class CON: RESTRICTIVE, ANDs with tenant_project_scope; only participants on the contract. No OR. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_party_authority.con_money_side': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'RULINGS §14 (L-062), RESTRICTIVE: money is read by the employer and the contractor of that contract only. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_commercial.con_contract_party': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0005 Amendment 4, class CON: RESTRICTIVE, ANDs with tenant_project_scope; only participants on the contract. No OR. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_commercial.con_money_side': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'RULINGS §14 (L-062), RESTRICTIVE: money is read by the employer and the contractor of that contract only. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_date_entries.con_party_insert': {
    roles: ['pm_app'],
    command: 'INSERT',
    reason:
      'RESTRICTIVE: an active party of the contract writes under its own participant. Which role writes which kind of entry is held by the trigger. Tested in contracts-dates.integration.test.ts.',
  },
  'public.contract.con_employer_update': {
    roles: ['pm_app'],
    command: 'UPDATE',
    reason:
      'RESTRICTIVE: only the employer, while active, edits a contract header. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_commercial.con_employer_insert': {
    roles: ['pm_app'],
    command: 'INSERT',
    reason:
      'RESTRICTIVE: only the employer, while active, records or changes a contract value. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_commercial.con_employer_update': {
    roles: ['pm_app'],
    command: 'UPDATE',
    reason:
      'RESTRICTIVE: only the employer, while active, records or changes a contract value. Mutation-tested in contracts-money.integration.test.ts.',
  },
  'public.contract_party.definer_read': {
    roles: ['pm_workflow_definer'],
    command: 'SELECT',
    reason:
      'Leader ruling R10: the work-item functions check the caller is a contract party before acting; read-only, bound to the transaction tenant and project.',
  },
  'public.workflow_timer.timer_due_for_tick': {
    roles: ['pm_timer'],
    command: 'SELECT',
    reason:
      'ADR-0014 D4: the tick role lists due timers across tenants (pending and fire_at <= now() only) and holds no privilege on any other table or any write. Same documented exception as outbox_event for pm_relay.',
  },
  'public.grt_workflow_timer.timer_due_for_tick': {
    roles: ['pm_timer'],
    command: 'SELECT',
    reason:
      'ADR-0014 D4: the same tick read as on workflow_timer (pending and due rows only, no write), for this record class.',
  },
  'public.con_workflow_timer.timer_due_for_tick': {
    roles: ['pm_timer'],
    command: 'SELECT',
    reason:
      'ADR-0014 D4: the same tick read as on workflow_timer (pending and due rows only, no write), for this record class.',
  },
  'public.workflow_timer_attempt.timer_own_scope': {
    roles: ['pm_app'],
    command: 'ALL',
    reason:
      'ADR-0014 D4: only the organisation and participant that scheduled a timer may read or write its bookkeeping, so nobody else can postpone or park it. RESTRICTIVE, ANDed with the tenant and project scope.',
  },
  'public.workflow_timer_attempt.timer_attempt_for_tick': {
    roles: ['pm_timer'],
    command: 'SELECT',
    reason:
      'ADR-0014 D4: the tick orders its queue by retry time. The row holds ids, counts and a code, no deadline and no record or instance id; pm_timer cannot write.',
  },
  'public.payment_claim.claim_due_for_tick': {
    roles: ['pm_timer'],
    command: 'SELECT',
    reason:
      'Spec 05 section 5.0: the reminder job lists claims whose due date is coming, across companies. The role holds SELECT on the id, tenant, project, claimant, due date and stage columns only, never an amount (that is another table), and writes nothing. Tested in payment-claims.session.integration.test.ts.',
  },
  'public.payment_claim_notice.claim_notice_for_tick': {
    roles: ['pm_timer'],
    command: 'SELECT',
    reason:
      'The reminder job leaves out what it has sent. SELECT on tenant, claim, kind and date only, and no write. Tested in payment-claims.session.integration.test.ts.',
  },
  'public.notification.prv_owner_org': {
    roles: ['pm_app'],
    command: 'SELECT',
    reason:
      'ADR-0015 D8 as amended: notification is class TEN so one feed can span projects; this RESTRICTIVE policy holds reads and updates to the organisation the row was made for. No OR. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification.prv_owner_org_update': {
    roles: ['pm_app'],
    command: 'UPDATE',
    reason:
      'ADR-0015 D8 as amended: notification is class TEN so one feed can span projects; this RESTRICTIVE policy holds reads and updates to the organisation the row was made for. No OR. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification.recipient_only': {
    roles: ['pm_app'],
    command: 'SELECT',
    reason:
      'ADR-0015 D8 as amended: notification is class TEN so one feed can span projects; this RESTRICTIVE policy holds reads and updates to the recipient. No OR. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification.recipient_only_update': {
    roles: ['pm_app'],
    command: 'UPDATE',
    reason:
      'ADR-0015 D8 as amended: notification is class TEN so one feed can span projects; this RESTRICTIVE policy holds reads and updates to the recipient. No OR. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification_preference.definer_read': {
    roles: ['pm_notification_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: the NOLOGIN owner of notification_muted_recipients reads only the transaction tenant; it cannot connect and holds SELECT on five columns. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.attendance_event.attendance_definer_insert': {
    roles: ['pm_grant_definer'],
    command: 'INSERT',
    reason:
      'RULINGS §3: record_attendance_event is the only writer of events; inside the transaction tenant and project only.',
  },
  'public.attendance_ingest.attendance_definer_read': {
    roles: ['pm_grant_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: record_attendance_event reads the inbox row it turns into an event, in the transaction project only.',
  },
  'public.attendance_devices.attendance_definer_read': {
    roles: ['pm_grant_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: record_attendance_event reads the owner and mode of the device, in the transaction project only.',
  },
  'public.worker.attendance_definer_read': {
    roles: ['pm_grant_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: record_attendance_event reads who holds a worker of the transaction tenant; three columns, none of them a name.',
  },
  'public.project_person.attendance_definer_read': {
    roles: ['pm_grant_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: record_attendance_event reads the assignments of the transaction project, to resolve a reference.',
  },
  'public.attendance_event.roster_definer_read': {
    roles: ['pm_roster_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: the NOLOGIN owner of attendance_presence_counts and attendance_superseded reads the swipes of the transaction project across holders. Nine columns, no name; the functions return counts, or direction and time for events the caller is granted.',
  },
  'public.attendance_event_decision.roster_definer_read': {
    roles: ['pm_roster_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: the same two functions read which swipes of the transaction project were confirmed or refused. Five columns, neither who decided nor why.',
  },
  'public.record_party_grant.roster_definer_read': {
    roles: ['pm_roster_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: attendance_superseded answers only for events the calling company is granted. Five columns of ids, tenant and project only.',
  },
  'public.project_person.roster_definer_read': {
    roles: ['pm_roster_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: the NOLOGIN owner of roster_deployed_headcount reads the assignments of the transaction project across holders. It cannot connect, holds SELECT on eight columns and returns counts only. Mutation-tested in roster-headcount.integration.test.ts.',
  },
  'public.worker.roster_definer_read': {
    roles: ['pm_roster_definer'],
    command: 'SELECT',
    reason:
      'RULINGS §3: the NOLOGIN owner of roster_deployed_headcount reads which workers of the transaction tenant are offboarded. It holds SELECT on three columns, none of them a name. Mutation-tested in roster-headcount.integration.test.ts.',
  },
  'public.notification_preference.recipient_only': {
    roles: ['pm_app'],
    command: 'SELECT',
    reason:
      'ADR-0015 D8 as amended: a person alone reads their own choices; this RESTRICTIVE policy holds reads to them. No OR. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification_preference.recipient_only_insert': {
    roles: ['pm_app'],
    command: 'INSERT',
    reason:
      'ADR-0015 D8 as amended: a person alone writes their own choices; this RESTRICTIVE policy holds the write to the recipient. No OR. The planner reads mutes through notification_muted_recipients. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification_preference.recipient_only_update': {
    roles: ['pm_app'],
    command: 'UPDATE',
    reason:
      'ADR-0015 D8 as amended: a person alone writes their own choices; this RESTRICTIVE policy holds the write to the recipient. No OR. The planner reads mutes through notification_muted_recipients. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification_user_settings.recipient_only': {
    roles: ['pm_app'],
    command: 'SELECT',
    reason:
      'ADR-0015 D8 as amended: a person alone reads their own choices; this RESTRICTIVE policy holds reads to them. No OR. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification_user_settings.recipient_only_insert': {
    roles: ['pm_app'],
    command: 'INSERT',
    reason:
      'ADR-0015 D8 as amended: a person alone writes their own choices; this RESTRICTIVE policy holds the write to the recipient. No OR. The planner reads mutes through notification_muted_recipients. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.notification_user_settings.recipient_only_update': {
    roles: ['pm_app'],
    command: 'UPDATE',
    reason:
      'ADR-0015 D8 as amended: a person alone writes their own choices; this RESTRICTIVE policy holds the write to the recipient. No OR. The planner reads mutes through notification_muted_recipients. Mutation-tested in notifications-rls.integration.test.ts.',
  },
  'public.chat_conversation.chat_conversation_pm_chat_read': {
    roles: ['pm_chat'],
    command: 'SELECT',
    reason:
      'ADR-0005 Amendment 10, ruling R10: the membership functions and triggers read conversations as the NOLOGIN definer role pm_chat; SELECT only, tenant and project of the transaction. Mutation-tested in chat-membership.integration.test.ts.',
  },
  'public.chat_member.chat_member_pm_chat_read': {
    roles: ['pm_chat'],
    command: 'SELECT',
    reason:
      'ADR-0005 Amendment 10, ruling R10: the same functions read the members as pm_chat; SELECT only, tenant and project of the transaction. Mutation-tested in chat-membership.integration.test.ts.',
  },
  'public.chat_message.chat_message_pm_chat_read': {
    roles: ['pm_chat'],
    command: 'SELECT',
    reason:
      'ADR-0005 Amendment 10, ruling R10: the trigger on who may still write in a channel reads as pm_chat; SELECT only, tenant and project of the transaction, never the text. Mutation-tested in chat-channel-writing.integration.test.ts.',
  },
  'public.chat_message_revision.chat_message_revision_pm_chat_read': {
    roles: ['pm_chat'],
    command: 'SELECT',
    reason:
      'ADR-0005 Amendment 10, ruling R10: the trigger on who may still write in a channel reads as pm_chat; SELECT only, tenant and project of the transaction, never the text. Mutation-tested in chat-channel-writing.integration.test.ts.',
  },
  'public.chat_conversation.chat_conversation_pm_chat_close': {
    roles: ['pm_chat'],
    command: 'UPDATE',
    reason:
      'ADR-0005 Amendment 10: the trigger that closes a channel its last person left writes its state as pm_chat; those two columns, tenant and project of the transaction. Mutation-tested in chat-channel-admins.integration.test.ts.',
  },
  'public.participants.participants_pm_chat_read': {
    roles: ['pm_chat'],
    command: 'SELECT',
    reason:
      'L-055 j: the reach trigger reads the party types of the caller and of the person admitted; SELECT on seven columns, tenant and project of the transaction.',
  },
  'public.project_members.project_members_pm_chat_read': {
    roles: ['pm_chat'],
    command: 'SELECT',
    reason:
      'L-055 j: the reach trigger checks that the person admitted sits under that party; SELECT on five columns, tenant and project of the transaction.',
  },
};
